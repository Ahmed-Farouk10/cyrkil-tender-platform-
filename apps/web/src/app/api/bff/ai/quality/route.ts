import { NextResponse } from "next/server";
import questions from "@/content/ai-eval/gold-questions.json";
import results from "@/content/ai-eval/results.json";

// Bundled at build time: the eval files ship inside apps/web (the Docker and Vercel builds only see this folder).
export const dynamic = "force-static";

export function GET(): NextResponse {
  return NextResponse.json({ results, questions });
}
