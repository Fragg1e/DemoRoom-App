import type { Request, RequestHandler, Response } from "express";
import { demoDetailsSchema } from "../models/demoModel.js";
import { BandService } from "../services/bandService.js";
import { DemoService } from "../services/demoService.js";
import { DemoVersionService } from "../services/demoVersionService.js";
import { NotFoundError } from "../utils/apperrors.js";
import mongoose from "mongoose";
import { commitMayHaveSucceeded } from "../utils/commitMayHaveSucceeded.js";
import { validateMp3 } from "../utils/validateMp3.js";

const bandService = new BandService();
const demoService = new DemoService();
const demoVersionService = new DemoVersionService();

export class DemoController {
    getAllDemos = async (req: Request, res: Response): Promise<void> => {
        const bands = await bandService.getBandsByUserId(req.user!.sub);
        const demos = await demoService.getAllDemos(bands.map(band => band._id.toString()));
        res.json(demos);
    };

    createDemo = async (req: Request, res: Response): Promise<void> => {
        const body = req.body ?? {};
        const result = demoDetailsSchema.shape.body.safeParse({
            ...body,
            bandId: res.locals.uploadBandId,
            tempo: body.tempo ? Number(body.tempo) : undefined
        });

        const file = req.file;

        if (!result.success || !file) {
            await demoService.removeUpload(file?.path);
            res.status(400).json({
                message: "Demo details and an MP3 recording are required",
                errors: result.success ? [] : result.error.issues
            });
            return;
        }

        const { title, description, bandId, tempo, key } = result.data;
        const userId = req.user!.sub;
        let created;
        try {
            await validateMp3(file.path);
            created = await mongoose.connection.transaction(async session => {
                const demo = await demoService.createDemo(title, description, userId, bandId, tempo, key, session);
                const firstVersion = await demoVersionService.createDemoVersion(
                    demo._id.toString(), file.path, "Initial version", { session, staged: true }
                );
                demo.currentVersionId = firstVersion._id;
                return { demo, firstVersion };
            });
        } catch (error) {
            if (!commitMayHaveSucceeded(error)) await demoService.removeUpload(file.path);
            throw error;
        }
        res.status(201).json(created);
    };

    getDemoById = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const demo = await demoService.getDemoById(req.params.id);

        if (!demo) {
            throw new NotFoundError("Demo not found");
        }

        res.json(demo);
    };

    updateDemo = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        //ensures the demo details are valid according to the schema, but doesnt check the bandId since it shouldn't be changed
        const demo = await demoService.getDemoById(req.params.id);

        if (!demo) {
            throw new NotFoundError("Demo not found");
        }
        
        const { title, description, tempo, key } = req.body;

        demo.title = title;
        demo.description = description;
        demo.set("tempo", tempo);
        demo.set("key", key);
        await demo.save();
        res.json(demo);
    }

    patchDemo = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const demo = await demoService.getDemoById(req.params.id);

        if (!demo) {
            throw new NotFoundError("Demo not found");
        }

        demo.set(req.body);
        await demo.save();
        res.json(demo);
    };

    deleteDemo = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const deleted = await demoService.deleteDemo(req.params.id);
        if (!deleted) {
            throw new NotFoundError("Demo not deleted");
        }
        res.status(204).send();
    };

    requireDemoCreator: RequestHandler<{ id: string }> = async (req, res, next) => { //requires you to be the creator of the demo to make changes 
        const userId = req.user!.sub;
    
        const demo = await demoService.getDemoById(req.params.id);
    
        if (!demo) {
            res.status(404).json({ message: "Demo not found" });
            return;
        }
    
        if (demo.userId.toString() !== userId) {
            res.status(403).json({ message: "Only the demo creator can edit or delete it" });
            return;
        }
    
        next();
    };

}
