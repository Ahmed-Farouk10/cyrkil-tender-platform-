// Checks for large tender uploads. Run from apps/web: npx tsx tests/storage_upload.check.ts
// Exits non-zero on the first failed check. The digests are the published SHA-256 test vectors (FIPS 180-2).
import assert from "node:assert/strict";
import { sha256Hex } from "../src/lib/sha256";

const ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

async function main(): Promise<void> {
  assert.equal(await sha256Hex(new Blob(["abc"])), ABC);
  assert.equal(await sha256Hex(new Blob([])), EMPTY);
  // Bytes split across parts hash the same as the joined bytes, so a file's chunking cannot change its digest.
  assert.equal(await sha256Hex(new Blob(["a", "bc"])), ABC);
  console.log("storage upload checks passed");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
