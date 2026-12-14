// Builds firestore.rules from the pieces in firestore/:
//   header.rules      top-of-file comment
//   sermon-app.rules  the sermon app's rules, written once, emitted twice:
//                       • Palouse Fellowship — as written (top-level collections)
//                       • Valley Covenant    — inside `match /churches/vc { … }`
//   leaders.rules     the leaders (PF Management) app's rules, once
// Run: npm run rules   (firebase.json also runs it before every rules deploy)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(root, "firestore", name), "utf8");
// Drop the explanatory comment block at the very top of a piece (up to the
// first blank line); it's for people editing the piece, not for the output.
const body = (text) => text.replace(/^(?:\/\/.*\n)+\n?/, "");

const header = read("header.rules").trimEnd();
const app = body(read("sermon-app.rules")).trimEnd();
const leaders = body(read("leaders.rules")).trimEnd();

// The church copies. PF's is the app rules untouched.
const CHURCHES = [{ id: "vc", name: "VALLEY COVENANT", root: "churches/vc" }];

function forChurch(church) {
  // Every function the app rules declare gets a church suffix, so the copies
  // can sit side by side in one file.
  const names = [...app.matchAll(/\bfunction\s+(\w+)\s*\(/g)].map((m) => m[1]);
  let text = app;
  for (const name of names) text = text.replace(new RegExp(`\\b${name}\\(`, "g"), `${church.id}_${name}(`);
  // Lookups (get/exists/getAfter, invite paths…) point at this church's docs.
  text = text.replaceAll("/databases/$(database)/documents/", `/databases/$(database)/documents/${church.root}/`);
  const indented = text.split("\n").map((line) => (line ? `  ${line}` : line)).join("\n");
  return [
    "    ////////////////////////////////////////////////////////////////////",
    `    // ${church.name} — the same sermon app rules, for ${church.root}/…`,
    "    // (generated from firestore/sermon-app.rules; don't edit here)",
    "    ////////////////////////////////////////////////////////////////////",
    "",
    `    match /${church.root} {`,
    indented,
    "    }",
  ].join("\n");
}

const out = [
  header,
  "",
  "service cloud.firestore {",
  "  match /databases/{database}/documents {",
  "",
  app,
  "",
  ...CHURCHES.map(forChurch),
  "",
  leaders,
  "",
  "    // Anything not listed above is closed.",
  "    match /{document=**} {",
  "      allow read, write: if false;",
  "    }",
  "  }",
  "}",
  "",
].join("\n");

fs.writeFileSync(path.join(root, "firestore.rules"), out);
console.log(`firestore.rules built (PF + ${CHURCHES.map((c) => c.id.toUpperCase()).join(", ")} + leaders).`);
