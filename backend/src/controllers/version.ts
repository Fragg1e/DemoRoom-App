import type { Request, Response } from "express";
import { DemoService } from "../services/demoService.js";
import { DemoVersionService } from "../services/demoVersionService.js";
import { NotFoundError } from "../utils/apperrors.js";
import { versionSchema } from "../models/demoVersionModel.js";
import { commitMayHaveSucceeded } from "../utils/commitMayHaveSucceeded.js";
import { validateMp3 } from "../utils/validateMp3.js";
import { relativeAudioPath } from "../utils/audioPaths.js";


const demoService = new DemoService();
const demoVersionService = new DemoVersionService();

export class VersionController {

    getAllVersions = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const versions = await demoVersionService.getVersionsByDemoId(req.params.id);
        res.json(versions);

    }

    createVersion = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const result = versionSchema.shape.body.safeParse(req.body);

        if (!result.success || !req.file) {
            await demoService.removeUpload(req.file?.path);

            res.status(400).json({
                message: "Recording and change note are required",
                errors: result.success ? [] : result.error.issues
            });
            return;
        }

        const { path } = req.file;
        let version;
        try {
            await validateMp3(path);
            version = await demoVersionService.createDemoVersion(req.params.id, path, result.data.changeNote, { staged: true });
        } catch (error) {
            if (!commitMayHaveSucceeded(error)) await demoService.removeUpload(path);
            throw error;
        }
        res.status(201).json(version);
    };

    getVersionById = async (req: Request<{ id: string, versionId: string }>, res: Response): Promise<void> => {
        const demoId = req.params.id;
        const versionId = Number(req.params.versionId);
        const version = await demoVersionService.getVersionById(demoId, versionId);

        if (!version) {
            res.status(404).json({
                message: "Version not found"
            });
            return;
        }

        res.json(version);
    };

    getVersionAudio = async (req: Request<{ id: string, versionId: string }>, res: Response): Promise<void> => {
        const demoId = req.params.id;
        const versionId = Number(req.params.versionId);
        const version = await demoVersionService.getVersionById(demoId, versionId);

        if (!version) {
            res.status(404).json({
                message: "Version not found"
            });
            return;
        }

        const audioPath = relativeAudioPath(version.audioPath);
        if (!audioPath) throw new NotFoundError("Audio file not found");
        res.attachment(`demo-v${versionId}.mp3`).sendFile(audioPath, { root: process.cwd() });
    };


}
