const required = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const port = Number(process.env.PORT || 3000);
const mysqlPort = Number(process.env.MYSQL_PORT || 3306);
const maxVideoUploadBytes = Number(
  process.env.MAX_VIDEO_UPLOAD_BYTES || 5 * 1024 * 1024 * 1024
);
const jwtSecret = required("JWT_SECRET");

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}
if (!Number.isInteger(mysqlPort) || mysqlPort < 1 || mysqlPort > 65535) {
  throw new Error("MYSQL_PORT must be an integer between 1 and 65535");
}
if (!Number.isSafeInteger(maxVideoUploadBytes) || maxVideoUploadBytes < 1) {
  throw new Error("MAX_VIDEO_UPLOAD_BYTES must be a positive safe integer");
}
if (Buffer.byteLength(jwtSecret, "utf8") < 32) {
  throw new Error("JWT_SECRET must be at least 32 bytes long");
}

module.exports = {
  port,
  nodeEnv: process.env.NODE_ENV || "development",
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "1h",
  maxVideoUploadBytes,
  mysql: {
    host: required("MYSQL_HOST"),
    port: mysqlPort,
    user: required("MYSQL_USER"),
    password: required("MYSQL_PASSWORD"),
    database: required("MYSQL_DATABASE"),
  },
  bunny: {
    libraryId: required("BUNNY_LIBRARY_ID"),
    apiKey: required("BUNNY_API_KEY"),
  },
};
