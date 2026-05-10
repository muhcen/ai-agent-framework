import express from "express";
import cors from "cors";
import { registerRoutes } from "./registerRoutes.js";

export function createApp() {
  const app = express();
  app.use(cors({ origin: true }));
  app.use(express.json({ limit: "1mb" }));
  registerRoutes(app);
  return app;
}
