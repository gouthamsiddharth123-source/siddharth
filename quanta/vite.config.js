import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), "");
  const apiTarget = process.env.QUANTA_DEV_API_TARGET || fileEnv.QUANTA_DEV_API_TARGET || "http://localhost:8787";
  const apiUrl = new URL(apiTarget);
  if (!["http:", "https:"].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password ||
      apiUrl.pathname !== "/" || apiUrl.search || apiUrl.hash) {
    throw new Error("QUANTA_DEV_API_TARGET must be an HTTP(S) origin without a path.");
  }
  const socketTarget = new URL(apiTarget);
  socketTarget.protocol = socketTarget.protocol === "https:" ? "wss:" : "ws:";

  return {
    server: {
      host: "0.0.0.0",
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: true
        },
        "/multiplayer": {
          target: socketTarget.origin,
          changeOrigin: true,
          ws: true
        }
      }
    },
    preview: {
      host: "0.0.0.0"
    }
  };
});
