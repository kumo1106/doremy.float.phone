import { NextRequest, NextResponse } from "next/server";
import { proxyFetch } from "@/lib/proxy-fetch";

export const maxDuration = 90;
export const dynamic = "force-dynamic";

/**
 * 小红书配图代理下载：服务端绕过 CDN 防盗链，转 base64 供前端注入 AI 消息。
 * POST { urls: string[] } → { ok, images: [{ url, base64, mime }] }
 * 只允许小红书 CDN 域名；单图超限（8MB）跳过；最多 9 张。
 */
const ALLOWED_IMAGE_HOSTS = ["xhscdn.com", "sns-img-qc.xhscdn.com", "sns-img-hw.xhscdn.com", "xiaohongshu.com", "xhscdn.cn"];

function imageHostAllowed(rawUrl: string): boolean {
    try {
        const host = new URL(rawUrl).hostname.toLowerCase();
        return ALLOWED_IMAGE_HOSTS.some(suffix => host === suffix || host.endsWith("." + suffix));
    } catch {
        return false;
    }
}

export async function POST(req: NextRequest) {
    try {
        const { urls } = await req.json() as { urls?: string[] };
        const list = Array.isArray(urls) ? urls.filter((u): u is string => typeof u === "string" && Boolean(u)).slice(0, 9) : [];
        if (list.length === 0) {
            return NextResponse.json({ ok: false, error: "请提供图片 URL 列表" }, { status: 400 });
        }

        const images = await Promise.all(list.map(async (url) => {
            if (!imageHostAllowed(url)) {
                return { url, base64: null, mime: "", error: "图片域名不在允许列表内" };
            }
            try {
                const res = await proxyFetch(url, {
                    headers: {
                        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
                        "Referer": "https://www.xiaohongshu.com/",
                    },
                    signal: AbortSignal.timeout(30000),
                });
                if (!res.ok) return { url, base64: null, mime: "", error: `HTTP ${res.status}` };
                const buf = await res.arrayBuffer();
                if (buf.byteLength > 8 * 1024 * 1024) return { url, base64: null, mime: "", error: "图片超过 8MB 上限" };
                const mime = (res.headers.get("Content-Type") || "image/jpeg").split(";")[0].trim();
                return {
                    url,
                    base64: Buffer.from(buf).toString("base64"),
                    mime,
                };
            } catch (err) {
                return { url, base64: null, mime: "", error: err instanceof Error ? err.message : String(err) };
            }
        }));

        const okImages = images.filter(img => img.base64);
        if (okImages.length === 0) {
            const sampleError = images.find(img => img.error)?.error || "下载失败";
            return NextResponse.json({ ok: false, error: `图片下载失败：${sampleError}` }, { status: 502 });
        }
        return NextResponse.json({ ok: true, images: okImages });
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return NextResponse.json({ ok: false, error: `图片代理下载失败：${message}` }, { status: 502 });
    }
}
