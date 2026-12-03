import { Router } from "express";
import { deposit, getBalance,getAllPositions,getSinglePosition } from "../controller/user-controller.js";
import { authMiddleware } from "../middleware/auth-middleware.js";

export const spotUserRouter = Router();

spotUserRouter.post("/balance", authMiddleware , getBalance );
spotUserRouter.post("/deposit", authMiddleware , deposit );

export const perpsUserRouter = Router();
perpsUserRouter.get("/balance", authMiddleware, getBalance);
perpsUserRouter.get("/position/:market", authMiddleware, getSinglePosition);
perpsUserRouter.get("/positions/", authMiddleware, getAllPositions);