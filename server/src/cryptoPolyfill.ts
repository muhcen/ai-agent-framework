import { webcrypto } from "node:crypto";

/** LangChain UUID helpers expect global Web Crypto (`crypto.getRandomValues`). Older Node lacks it. */
if (typeof globalThis.crypto === "undefined") {
  globalThis.crypto = webcrypto as Crypto;
}
