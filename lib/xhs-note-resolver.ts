// lib/xhs-note-resolver.ts
// 小红书笔记链接 → 结构化数据（服务端专用，供 /api/xhs/card 使用）。
// 原理：手机 UA 打开笔记页，HTML 里内嵌 window.__INITIAL_STATE__ JSON，
// 从中提取标题/正文/作者/配图/互动数/首屏评论，不需要登录态。
// 注意：小红书反爬策略可能随时收紧，抓取失败时由前端降级为普通链接。

import { proxyFetch } from "./proxy-fetch";

export type XhsComment = {
    user: string;
    content: string;
    ipLocation?: string;
};

export type XhsNoteData = {
    title: string;
    author: string;
    desc: string;
    images: string[];
    imageCount: number;
    likedCount: number;
    commentCount: number;
    collectedCount: number;
    comments: XhsComment[];
    noteType: "post" | "video";
    url: string;
};

const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const XHS_HOSTS = ["xiaohongshu.com", "xhslink.com", "xhslink.cn"];

export function isXiaohongshuUrl(rawUrl: string): boolean {
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.toLowerCase().replace(/^www\./, "");
        return XHS_HOSTS.some(root => host === root || host.endsWith("." + root));
    } catch {
        return false;
    }
}

/** 展开 xhslink 短链到 xiaohongshu.com 笔记页（手动逐跳跟随，只允许落到小红书域名）。 */
export async function expandXhsShortLink(rawUrl: string): Promise<string> {
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.toLowerCase().replace(/^www\./, "");
        if (host !== "xhslink.com" && host !== "xhslink.cn") return rawUrl;
        let current = rawUrl;
        for (let hop = 0; hop < 5; hop += 1) {
            const res = await proxyFetch(current, {
                method: "GET",
                redirect: "manual",
                headers: { "User-Agent": MOBILE_UA },
                signal: AbortSignal.timeout(15000),
            });
            const location = res.headers.get("location");
            if (res.status >= 300 && res.status < 400 && location) {
                current = new URL(location, current).toString();
                continue;
            }
            break;
        }
        const finalHost = new URL(current).hostname.toLowerCase().replace(/^www\./, "");
        if (finalHost === "xiaohongshu.com" || finalHost.endsWith(".xiaohongshu.com")) return current;
        return rawUrl;
    } catch {
        return rawUrl;
    }
}

function unescapeUnicode(text: string): string {
    return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function normalizeImageUrl(raw: string): string {
    let url = unescapeUnicode(raw);
    if (url.startsWith("//")) url = "https:" + url;
    // 去掉可能尾随的转义斜杠残留
    url = url.replace(/\\\//g, "/");
    return url;
}

/** 从 HTML 里提取 __INITIAL_STATE__ JSON（兼容两种路径写法）。 */
function extractInitialState(html: string): Record<string, unknown> | null {
    const marker = "window.__INITIAL_STATE__=";
    const idx = html.indexOf(marker);
    if (idx < 0) return null;
    const start = idx + marker.length;
    // 从等号后第一个 { 开始做括号配平
    const braceStart = html.indexOf("{", start);
    if (braceStart < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = braceStart; i < html.length; i += 1) {
        const ch = html[i];
        if (escaped) { escaped = false; continue; }
        if (ch === "\\") { escaped = true; continue; }
        if (ch === "\"") { inString = !inString; continue; }
        if (inString) continue;
        if (ch === "{") depth += 1;
        else if (ch === "}") {
            depth -= 1;
            if (depth === 0) {
                const jsonText = html.slice(braceStart, i + 1);
                try {
                    return JSON.parse(jsonText) as Record<string, unknown>;
                } catch {
                    return null;
                }
            }
        }
    }
    return null;
}

function pick(obj: unknown, paths: string[]): unknown {
    for (const path of paths) {
        let current: unknown = obj;
        let ok = true;
        for (const key of path.split(".")) {
            if (!current || typeof current !== "object") { ok = false; break; }
            current = (current as Record<string, unknown>)[key];
        }
        if (ok && current !== undefined && current !== null) return current;
    }
    return undefined;
}

function toText(value: unknown): string {
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    return "";
}

function toNum(value: unknown): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

/** 从嵌套对象里取出数组（兼容 noteData.data.noteData 与 noteData.normalNotePreloadData 两种结构）。 */
function findArray(obj: unknown, keys: string[]): unknown[] {
    for (const key of keys) {
        const value = (obj as Record<string, unknown>)?.[key];
        if (Array.isArray(value)) return value;
    }
    return [];
}

function extractImages(note: Record<string, unknown>): string[] {
    const out: string[] = [];
    const imageList = findArray(note, ["imageList", "images"]);
    for (const item of imageList) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const infoList = Array.isArray(rec.infoList) ? rec.infoList : [];
        const firstInfo = infoList[0] && typeof infoList[0] === "object" ? infoList[0] as Record<string, unknown> : {};
        const url = toText(rec.urlDefault ?? rec.url ?? rec.originalUrl ?? firstInfo.url);
        if (url && /^https?:\/\//i.test(normalizeImageUrl(url))) {
            const normalized = normalizeImageUrl(url);
            if (!out.includes(normalized)) out.push(normalized);
        }
        if (out.length >= 9) break;
    }
    // 兜底：直接从 note 里找 url 字段
    if (out.length === 0) {
        const raw = toText(note.url);
        if (raw && /^https?:\/\//i.test(raw)) out.push(normalizeImageUrl(raw));
    }
    return out;
}

function extractComments(state: Record<string, unknown>, noteId: string): XhsComment[] {
    const out: XhsComment[] = [];
    // 常见路径：state.noteData.data.comments / state.noteData.comments
    const commentsRaw = pick(state, ["noteData.data.comments", "noteData.comments"]) as unknown;
    const comments = Array.isArray(commentsRaw) ? commentsRaw : [];
    for (const item of comments) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const userInfo = rec.userInfo && typeof rec.userInfo === "object" ? rec.userInfo as Record<string, unknown> : {};
        const user = toText(userInfo.nickname ?? rec.nickname ?? rec.userName) || "用户";
        const content = toText(rec.content ?? rec.text);
        if (!content.trim()) continue;
        out.push({
            user,
            content: content.trim(),
            ipLocation: toText(rec.ipLocation ?? rec.ip_label) || undefined,
        });
    }
    void noteId;
    return out.slice(0, 10);
}

/**
 * 抓取并解析一篇小红书笔记。
 * 抛错时给出可读中文原因，调用方据此返回给前端做降级。
 */
export async function resolveXhsNote(rawUrl: string): Promise<XhsNoteData> {
    const finalUrl = await expandXhsShortLink(rawUrl);
    if (!isXiaohongshuUrl(finalUrl)) {
        throw new Error("链接不是小红书分享链接");
    }
    const res = await proxyFetch(finalUrl, {
        headers: { "User-Agent": MOBILE_UA, "Accept": "text/html,application/xhtml+xml" },
        signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
        throw new Error(`小红书页面请求失败（HTTP ${res.status}）`);
    }
    const html = await res.text();
    const state = extractInitialState(html);
    if (!state) {
        throw new Error("未能从页面解析到笔记数据（页面结构可能已变化或触发风控）");
    }

    const noteDataRaw = pick(state, ["noteData.data.noteData", "noteData.normalNotePreloadData"]) as unknown;
    const note = (noteDataRaw && typeof noteDataRaw === "object" ? noteDataRaw : {}) as Record<string, unknown>;
    if (!note || Object.keys(note).length === 0) {
        throw new Error("笔记数据为空（笔记可能已删除或需要登录）");
    }

    const title = toText(pick(note, ["title"]));
    const author = toText(pick(note, ["user.nickname", "author.nickname"]));
    const desc = toText(pick(note, ["desc", "content"]));
    const noteType: "post" | "video" = toText(pick(note, ["type", "noteType"])) === "video" ? "video" : "post";
    const images = extractImages(note);
    const likedCount = toNum(pick(note, ["interactInfo.likedCount", "likedCount"]));
    const commentCount = toNum(pick(note, ["interactInfo.commentCount", "commentCount"]));
    const collectedCount = toNum(pick(note, ["interactInfo.collectedCount", "collectedCount"]));
    const comments = extractComments(state, toText(pick(note, ["noteId", "id"])));

    return {
        title: title || "无标题",
        author: author || "小红书用户",
        desc,
        images,
        imageCount: images.length,
        likedCount,
        commentCount,
        collectedCount,
        comments,
        noteType,
        url: finalUrl,
    };
}
