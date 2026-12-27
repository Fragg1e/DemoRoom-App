import { availableDemo, DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import type { ReleaseTrack } from "../models/release.js";
import { ValidationError } from "../utils/apperrors.js";

export async function releaseDemos(bandId: string, selected?: string[]) {
    const demos = await DemoModel.find({ ...availableDemo, bandId }).select("title currentVersionId").sort({ title: 1 }).lean();
    const versions = await DemoVersionModel.find({
        demoId: { $in: demos.map(demo => demo._id) },
        ...(selected && { _id: { $in: [...new Set([...selected, ...demos.map(d => d.currentVersionId)])] } })
    })
        .select("demoId versionNumber durationSeconds").sort({ versionNumber: -1 }).lean();
    const mixesByDemo = new Map<string, { _id: string; versionNumber: number; durationSeconds?: number }[]>();
    for (const version of versions) {
        const key = String(version.demoId);
        const mixes = mixesByDemo.get(key) ?? [];
        const { durationSeconds } = version;
        mixes.push({
            _id: String(version._id),
            versionNumber: version.versionNumber,
            ...(durationSeconds === undefined ? {} : { durationSeconds })
        });
        mixesByDemo.set(key, mixes);
    }
    return demos.map(({ _id, title, currentVersionId }) => ({
        _id, title, currentVersionId, versions: mixesByDemo.get(String(_id)) ?? [],
        ...(selected && { partial: true })
    }));
}

export async function validateNewTracks(bandId: string, tracks: ReleaseTrack[], saved: ReleaseTrack[]) {
    const link = ({ demoId, versionId }: ReleaseTrack) => JSON.stringify([demoId, versionId]);
    const savedLinks = new Map<string, number>();
    for (const track of saved) {
        const key = link(track);
        savedLinks.set(key, (savedLinks.get(key) ?? 0) + 1);
    }
    const candidates = tracks.filter(track => {
        if (!track.demoId) return false;
        const key = link(track);
        const existing = savedLinks.get(key) ?? 0;
        if (!existing) return true;
        savedLinks.set(key, existing - 1);
        return false;
    });
    if (!candidates.length) return;

    const demos = await DemoModel.find({ ...availableDemo, bandId, _id: { $in: candidates.map(track => track.demoId) } })
        .select("_id").lean();
    const demoIds = new Set(demos.map(demo => String(demo._id)));
    if (candidates.some(track => !demoIds.has(track.demoId!))) {
        throw new ValidationError("Choose a demo from this workspace.", []);
    }

    const withMix = candidates.filter(track => track.versionId);
    if (!withMix.length) return;
    const versions = await DemoVersionModel.find({ _id: { $in: withMix.map(track => track.versionId) } })
        .select("demoId").lean();
    const mixDemo = new Map(versions.map(version => [String(version._id), String(version.demoId)]));
    if (withMix.some(track => mixDemo.get(track.versionId!) !== track.demoId)) {
        throw new ValidationError("Choose a mix belonging to this demo.", []);
    }
}
