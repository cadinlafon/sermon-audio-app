const { createHmac, timingSafeEqual } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall, onRequest } = require("firebase-functions/v2/https");

initializeApp();

// Both church apps share this Firebase project and its one Firestore
// database. Palouse Fellowship's collections are at the top level; Valley
// Covenant's live under churches/vc/ (churches/vc/users, …).
const CHURCH_ROOTS = { pf: "", vc: "churches/vc/" };
function churchCollection(app, name) {
  const root = CHURCH_ROOTS[app || "pf"];
  if (root === undefined) throw new HttpsError("invalid-argument", "Unknown app");
  return getFirestore().collection(`${root}${name}`);
}

const GITHUB_WEBHOOK_SECRET = defineSecret("GITHUB_WEBHOOK_SECRET");
const EXPECTED_GITHUB_REPOSITORY = "cadinlafon/sermon-audio-app";

exports.logGitHubDeployment = onRequest(
  { secrets: [GITHUB_WEBHOOK_SECRET] },
  async (req, res) => {
    res.set("Cache-Control", "no-store");

    if (req.method !== "POST") {
      return res.status(405).send("Method not allowed");
    }

    if (req.get("x-github-event") !== "deployment_status") {
      return res.status(202).send("Ignored event");
    }

    const rawBody = req.rawBody;
    const signature = req.get("x-hub-signature-256") || "";
    if (!Buffer.isBuffer(rawBody) || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
      return res.status(401).send("Invalid signature");
    }

    const expectedSignature = Buffer.from(
      `sha256=${createHmac("sha256", GITHUB_WEBHOOK_SECRET.value()).update(rawBody).digest("hex")}`,
      "utf8"
    );
    const receivedSignature = Buffer.from(signature, "utf8");
    if (
      expectedSignature.length !== receivedSignature.length ||
      !timingSafeEqual(expectedSignature, receivedSignature)
    ) {
      return res.status(401).send("Invalid signature");
    }

    const payload = req.body;
    if (payload?.repository?.full_name !== EXPECTED_GITHUB_REPOSITORY) {
      return res.status(202).send("Ignored repository");
    }

    const deployment = payload?.deployment;
    const status = payload?.deployment_status;
    if (status?.state !== "success") {
      return res.status(202).send("Ignored non-successful deployment");
    }

    const sha = deployment?.sha;
    const statusId = status?.id;
    if (!/^[a-f0-9]{40}$/i.test(sha || "") || !Number.isSafeInteger(statusId)) {
      return res.status(400).send("Missing deployment commit or status ID");
    }

    let commitMessage;
    try {
      const response = await fetch(
        `https://api.github.com/repos/${EXPECTED_GITHUB_REPOSITORY}/commits/${sha}`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "sermon-audio-app-deployment-logger",
          },
        }
      );
      if (!response.ok) {
        console.error("GitHub commit lookup failed", response.status, sha);
        return res.status(502).send("Could not retrieve deployment commit details");
      }
      const commit = await response.json();
      commitMessage = typeof commit?.commit?.message === "string" ? commit.commit.message.trim() : "";
    } catch (error) {
      console.error("GitHub commit lookup failed", error);
      return res.status(502).send("Could not retrieve deployment commit details");
    }

    if (!commitMessage) {
      return res.status(502).send("GitHub did not return a commit message");
    }

    const environment = typeof deployment.environment === "string"
      ? deployment.environment.slice(0, 100)
      : "unknown";
    const commitTitle = commitMessage.split(/\r?\n/, 1)[0].slice(0, 300);
    const db = getFirestore();
    const logRef = db.collection("adminActions").doc(`github-deployment-${statusId}`);

    try {
      await db.runTransaction(async (transaction) => {
        const existing = await transaction.get(logRef);
        if (existing.exists) return;

        transaction.create(logRef, {
          category: "deployment",
          action: `Deployment to ${environment} succeeded`,
          targetType: "GitHub deployment",
          targetId: sha,
          targetLabel: `${commitTitle} (${sha.slice(0, 7)})`,
          before: null,
          after: {
            commitMessage: commitMessage.slice(0, 3000),
            commitSha: sha,
            environment,
            deploymentId: deployment.id || null,
            statusId,
            statusUrl: status.target_url || null,
            environmentUrl: status.environment_url || null,
            repository: EXPECTED_GITHUB_REPOSITORY,
          },
          adminId: "github-actions",
          adminEmail: null,
          adminName: "GitHub Actions",
          deviceId: null,
          device: null,
          createdAt: FieldValue.serverTimestamp(),
        });
      });
    } catch (error) {
      console.error("Could not record GitHub deployment", error);
      return res.status(500).send("Could not record deployment");
    }

    return res.status(200).send("Deployment recorded");
  }
);

exports.sendPushNotification = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Not logged in");
  }

  // Admin role is checked in the calling church's own database, so a PF
  // admin isn't automatically a VC admin (and vice versa).
  const app = request.data?.app;
  const users = churchCollection(app, "users");
  const userDoc = await users.doc(request.auth.uid).get();

  if (!userDoc.exists || userDoc.data().role !== "admin") {
    throw new HttpsError("permission-denied", "Not admin");
  }

  const { title, body, targetUserId } = request.data;

  if (!title || !body || !targetUserId) {
    throw new HttpsError(
      "invalid-argument",
      "Title, body, and targetUserId are required"
    );
  }

  const tokens = [];

  if (targetUserId === "all") {
    const usersSnap = await users.get();

    usersSnap.forEach((doc) => {
      const token = doc.data().fcmToken || doc.data().pushToken;
      if (token) tokens.push(token);
    });
  } else {
    const targetDoc = await users.doc(targetUserId).get();
    const token = targetDoc.data()?.fcmToken || targetDoc.data()?.pushToken;

    if (token) tokens.push(token);
  }

  await churchCollection(app, "notifications").add({
    title,
    body,
    targetUserId,
    createdAt: FieldValue.serverTimestamp(),
  });

  if (tokens.length === 0) {
    return {
      success: true,
      sent: 0,
    };
  }

  const response = await getMessaging().sendEachForMulticast({
    tokens,
    notification: {
      title,
      body,
    },
  });

  return {
    success: true,
    sent: response.successCount,
    failed: response.failureCount,
  };
});
