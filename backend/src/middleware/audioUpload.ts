import multer from "multer";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

import type { RequestHandler } from "express";
import { AudioCleanupModel } from "../models/audioCleanupModel.js";

let activeUploads = 0;

export const limitConcurrentUploads: RequestHandler = (_req, res, next) => {
    if (activeUploads >= 4) {
        res.set("Retry-After", "5").status(503).json({ message: "Too many uploads in progress. Try again shortly." });
        return;
    }
    activeUploads += 1;
    res.once("close", () => { activeUploads -= 1; });
    next();
};

const uploadDirectory = path.resolve("uploads");

mkdirSync(uploadDirectory, { recursive: true }); //creates uploads folder if it isnt there 

const storage = multer.diskStorage({ //tells multer where to store the uploaded files and what to name them
    destination: uploadDirectory,

    filename: (_req, _file, callback) => {
        const name = `${randomUUID()}.mp3`;
        // Keep a cleanup record even if the request or process stops during the upload.
        void AudioCleanupModel.create({
            path: `uploads/${name}`,
            availableAt: new Date(Date.now() + 60 * 60_000),
            staged: true
        }).then(() => callback(null, name), error => callback(error, ""));
    }
});

export const audioUpload = multer({
    storage,
    limits: {
        fileSize: 50 * 1024 * 1024,
        files: 1,
        fields: 5,
        fieldSize: 24 * 1024
    },
    
    //just allows mp3s to be uploaded for now
    fileFilter: (req, file, callback) => { 
        const extension = path.extname(file.originalname).toLowerCase();

        if (extension !== ".mp3") {
            return callback(new Error("Please upload an MP3 file")); 
        }

        callback(null, true);
    }, 
})
