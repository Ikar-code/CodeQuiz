import { NextResponse } from "next/server";
import { UserError } from "../../../lib/zip";
import { requireUser } from "../../../lib/auth";
import { generateQuiz, readZipUpload, readQuizOptions } from "../../../lib/generate";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (message, status = 500) => NextResponse.json({ error: message }, { status });

export async function POST(req) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return fail(auth.error, 401);

    const form = await req.formData();
    const file = readZipUpload(form);
    const options = readQuizOptions(form);

    const quiz = await generateQuiz({
      buffer: Buffer.from(await file.arrayBuffer()),
      projectName: file.name.replace(/\.zip$/i, ""),
      ...options,
    });

    return NextResponse.json(quiz);
  } catch (e) {
    if (e instanceof UserError) return fail(e.message, e.status || 400);
    console.error("[generate]", e);
    return fail(e.message || "Erreur interne.", 500);
  }
}
