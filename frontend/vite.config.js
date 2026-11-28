import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Django backend allows http://localhost:5173 and http://127.0.0.1:5173 (CORS_ORIGINS in backend/.env).
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
});
