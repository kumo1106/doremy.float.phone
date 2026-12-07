import { NextRequest, NextResponse } from "next/server";
import { resolveXhsNote } from "@/lib/xhs-note-resolver";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * 小红书笔记链接 → 结构化笔记数据（标题/正文/作者/配图/互动数/评论）。
 * POST { url } → { ok, note }
 * 失败返回 { ok:false, error }（前端据此降级为普通链接气泡）。
 */
export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json() as { url?: string };
        if (!url || typeof url !== "string" || !/^https?:\/\//i.test(url)) {
            return NextResponse.json({ ok: false, error: "请提供 http/https 小红书链接" }, { status: 400 });
        }
        const note = await resolveXhsNote(url);
        return NextResponse.json({ ok: true, note });
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return NextResponse.json({ ok: false, error: message }, { status: 422 });
    }
}
