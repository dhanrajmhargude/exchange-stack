import { Router } from "express";
import { authMiddleware } from "../middleware/auth-middleware";
import { getDepth } from "../controller/market-controller";

export const spotMarketRouter = Router();

spotMarketRouter.use(authMiddleware);
spotMarketRouter.post("/:symbol" , getDepth);

export const perpsMarketRouter = Router();
perpsMarketRouter.use(authMiddleware);
perpsMarketRouter.get("/:symbol",getDepth);