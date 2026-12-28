const { createHash } = require("node:crypto");

function cloudinarySignature({ apiSecret, params = {} } = {}) {
  if (!apiSecret) throw new Error("CLOUDINARY_API_SECRET is not configured.");
  const payload = Object.keys(params)
    .filter(key => params[key] !== undefined && params[key] !== null && params[key] !== "")
    .sort()
    .map(key => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1").update(`${payload}${apiSecret}`).digest("hex");
}

function buildUploadSignature({ cloudName, apiKey, apiSecret, folder = "swiftfind/products", timestamp } = {}) {
  if (!cloudName || !apiKey || !apiSecret) return null;
  const issuedAt = Number(timestamp) || Math.floor(Date.now() / 1000);
  return {
    cloudName,
    apiKey,
    folder,
    timestamp: issuedAt,
    signature: cloudinarySignature({ apiSecret, params: { folder, timestamp: issuedAt } })
  };
}

module.exports = {
  cloudinarySignature,
  buildUploadSignature
};
