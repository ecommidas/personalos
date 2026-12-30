import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Trang web cho iPhone: build ra ../public để Worker phục vụ cùng địa chỉ với API.
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"] },
  build: { outDir: "../public", emptyOutDir: true, target: "es2020" },
});
