import { Router } from "express";
import { cancelOrder, getOrder, createOrder } from "../controller/order-controller";
import { authMiddleware } from "../middleware/auth-middleware";

export const spotOrderRouter = Router();

spotOrderRouter.use(authMiddleware);
spotOrderRouter.post("/",createOrder);
spotOrderRouter.post("/cancel",cancelOrder);
spotOrderRouter.post("/:id",getOrder);

export const perpsOrderRouter = Router();
perpsOrderRouter.post("/",authMiddleware,createOrder);
perpsOrderRouter.post("/cancel",authMiddleware,cancelOrder);
perpsOrderRouter.get("/:id",authMiddleware,getOrder);
// need to implment this perpsOrderRouter