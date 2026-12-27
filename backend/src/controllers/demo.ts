import type { Request, RequestHandler, Response } from "express";
import { demoDetailsSchema } from "../models/demoModel.js";
import { BandService } from "../services/bandService.js";
import { BandModel } from "../models/bandModel.js";
import { UserModel } from "../models/userModel.js";
import { DemoService } from "../services/demoService.js";
import { DemoVersionService } from "../services/demoVersionService.js";
import { NotFoundError } from "../utils/apperrors.js";

const bandService = new BandService();
const demoService = new DemoService();
const demoVersionService = new DemoVersionService();

export class DemoController {
    getAllDemos = async (req: Request, res: Response): Promise<void> => {
        if (req.query.pageSize === "100") {
            const { workspace, before } = req.query;
            const ids = await BandModel.distinct("_id", {
                memberIds: req.user!.sub, ...(workspace && { _id: String(workspace) })
            });
            const rows = await demoService.getAllDemos(ids.map(String), { page: true, before: String(before ?? "") });
            const items = rows.slice(0, 100);
            const last = items.at(-1);
            res.set("Cache-Control", "private, no-store").json({
                items, before: rows.length > 100 && last ? `${last.updatedAt?.getTime() ?? "none"}_${last._id}` : null
            });
            return;
        }
        const bands = await bandService.getBandsByUserId(req.user!.sub);
        const demos = await demoService.getAllDemos(bands.map(band => band._id.toString()));
        res.json(demos);
    };

    createDemo = async (req: Request, res: Response): Promise<void> => {
        const body = req.body ?? {};
        const result = demoDetailsSchema.shape.body.safeParse({
            ...body,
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

        let band;
        try {
            band = await bandService.findBandById(bandId);
        } catch (error) {
            await demoService.removeUpload(file.path);
            throw error;
        }

        if (!band) {
            await demoService.removeUpload(file.path);
            res.status(404).json({ message: "Band not found" });
            return;
        }

        if (!band.memberIds.some(memberId => memberId.toString() === userId)) {
            await demoService.removeUpload(file.path);
            res.status(403).json({ message: "You must be a member of this band" });
            return;
        }

        const publication = await demoVersionService.createDemoWithVersion(
            { title, description, userId, bandId, tempo, key },
            file.path
        );
        res.status(201).json(publication);
    };

    getDemoById = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const demo = await demoService.getDemoById(req.params.id);

        if (!demo) {
            throw new NotFoundError("Demo not found");
        }

        const band = res.locals.demoWorkspace as Awaited<ReturnType<BandService["findBandById"]>> | undefined;
        if (!band) throw new NotFoundError("Demo not found");
        const artist = band.personal
            ? await UserModel.findById(demo.userId).select("username").lean().then(owner => owner && ({ name: owner.username }))
            : { name: band.name, bandId: band._id.toString() };
        res.json({ ...demo.toJSON(), artist });
    };

    updateDemo = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const { title, description, tempo, key } = req.body;
        res.json(await demoService.editDemo(req.params.id, req.user!.sub, { title, description, tempo, key }));
    }

    patchDemo = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        res.json(await demoService.editDemo(req.params.id, req.user!.sub, req.body));
    };

    deleteDemo = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
        const deleted = await demoService.deleteDemo(req.params.id, req.user!.sub);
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
