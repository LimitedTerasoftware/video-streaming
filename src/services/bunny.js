const https = require("node:https");
const config = require("../config");

class BunnyError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "BunnyError";
    this.status = status;
  }
}

async function request(method, path, body) {
  const response = await fetch(`https://video.bunnycdn.com${path}`, {
    method,
    headers: {
      AccessKey: config.bunny.apiKey,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const responseText = await response.text();
  let responseBody = null;

  if (responseText) {
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      responseBody = null;
    }
  }

  if (!response.ok) {
    throw new BunnyError(`Bunny Stream request failed with status ${response.status}`);
  }
  return responseBody;
}

function libraryPath(guid = "") {
  const base = `/library/${encodeURIComponent(config.bunny.libraryId)}/videos`;
  return guid ? `${base}/${encodeURIComponent(guid)}` : base;
}

async function createVideo(title) {
  const video = await request("POST", libraryPath(), { title });
  if (!video || typeof video.guid !== "string" || !video.guid) {
    throw new BunnyError("Bunny Stream returned a video without a GUID");
  }
  return video;
}

async function deleteVideo(guid) {
  await request("DELETE", libraryPath(guid));
}

function uploadVideo({ guid, body, contentType, contentLength }) {
  return new Promise((resolve, reject) => {
    const upstream = https.request(
      {
        hostname: "video.bunnycdn.com",
        method: "PUT",
        path: libraryPath(guid),
        headers: {
          AccessKey: config.bunny.apiKey,
          "Content-Type": contentType,
          "Content-Length": contentLength,
        },
      },
      (response) => {
        let responseBytes = 0;
        response.on("data", (chunk) => {
          responseBytes += chunk.length;
          if (responseBytes > 64 * 1024) {
            response.destroy(new BunnyError("Bunny Stream response was too large"));
          }
        });
        response.on("end", () => resolve(response.statusCode || 502));
        response.on("error", reject);
      }
    );

    upstream.on("error", reject);
    body.on("error", reject);
    body.pipe(upstream);
  });
}

module.exports = { BunnyError, createVideo, deleteVideo, uploadVideo };
