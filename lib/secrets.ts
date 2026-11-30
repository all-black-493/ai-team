import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto"

// AES-256-GCM, keyed from ENCRYPTION_KEY (any long random string). The app
// and the agent worker need the same one.
function key() {
  const secret = process.env.ENCRYPTION_KEY
  if (!secret || secret.length < 32) {
    throw new Error(
      "Set ENCRYPTION_KEY to a random string of at least 32 characters to connect GitHub."
    )
  }
  return Buffer.from(hkdfSync("sha256", secret, "ai-team", "github-token", 32))
}

export function canEncrypt() {
  return (process.env.ENCRYPTION_KEY?.length ?? 0) >= 32
}

export function encrypt(plain: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key(), iv)
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64")))
    .join(":")
}

export function decrypt(sealed: string) {
  const [version, iv, tag, data] = sealed.split(":")
  if (version !== "v1" || !iv || !tag || !data) {
    throw new Error("Not an encrypted value")
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(iv, "base64")
  )
  decipher.setAuthTag(Buffer.from(tag, "base64"))
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64")),
    decipher.final(),
  ]).toString("utf8")
}
