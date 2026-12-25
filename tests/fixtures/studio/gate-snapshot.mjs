import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function approvedDigest(root, files) {
  const digest = (data) => createHash("sha256").update(data).digest("hex");
  const manifest = files.map((parts) => {
    const file = join(...parts);
    return [file, digest(readFileSync(join(root, file)))];
  });
  return digest(JSON.stringify(manifest));
}
