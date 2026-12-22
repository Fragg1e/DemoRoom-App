import type { Request, RequestHandler, Response } from "express";
import { CommentService, sendThreadAuthor } from "../services/commentService.js";
import {DemoVersionService} from "../services/demoVersionService.js";

import { DemoModel } from "../models/demoModel.js";
import { NotFoundError } from "../utils/apperrors.js";
import { protectIdentity } from "../services/profilePhoto.js";

const commentService = new CommentService();
const demoVersionService = new DemoVersionService();

export function libraryAuthor(audience: "band" | "listeners", photo: boolean): RequestHandler<{
    id: string; versionId: string; authorId: string;
}> {
    return async (req, res) => {
        protectIdentity(res);
        const { id, versionId, authorId } = req.params;
        const version = await demoVersionService.getVersionById(id, Number(versionId));
        const demo = version && await DemoModel.findById(id).select("bandId");
        if (!version || !demo) throw new NotFoundError("Version not found");

        await sendThreadAuthor(res, {
            versionId: version._id, bandId: demo.bandId, viewerId: req.user!.sub, audience
        }, authorId, photo);
    };
}

export class CommentController { 
    
    getCommentsByVersionId = async (req: Request<{ id: string; versionId: string }>, res: Response): Promise<void> => {
        const { id, versionId } = req.params;
        const version = await demoVersionService.getVersionById(id, Number(versionId));

        if (!version) {
            res.status(404).json({ message: "Version not found" });
            return;
        }

        const comments = await commentService.getCommentsByVersionId(
            version._id.toString()
        );
        protectIdentity(res);
        res.status(200).json(comments);
    };

    createComment = async (req: Request<{ id: string; versionId: string }>, res: Response): Promise<void> => {
        const { id, versionId } = req.params;
        const version = await demoVersionService.getVersionById(id, Number(versionId));

         if (!version) {
            res.status(404).json({
                message: "Version not found"
            });
            return;
        }

        const { text: commentText } = req.body;
        const userId = req.user!.sub;

        const comment = await commentService.createComment(version._id.toString(), userId, commentText); //creates the comment
        protectIdentity(res);
        res.status(201).json(comment);
    }
}