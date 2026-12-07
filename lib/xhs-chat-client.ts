// lib/xhs-chat-client.ts
// 聊天里发小红书链接 → 抓笔记数据 + 代理下载图片转 base64。
// 纯客户端逻辑，调用本站 /api/xhs/card 与 /api/xhs/images 两个服务端接口。

export type XhsNoteData = {
    title: string;
    author: string;
    desc: string;
    images: string[];
    imageCount: number;
    likedCount: number;
    commentCount: number;
    collectedCount: number;
    comments: Array<{ user: string; content: string; ipLocation?: string }>;
    noteType: "post" | "video";
    url: string;
};

const XHS_HOSTS = ["xiaohongshu.com", "xhslink.com", "xhslink.cn"];

/** 从文本中提取第一个小红书链接（无则返回空）。 */
export function findXiaohongshuUrl(text: string): string {
    const matches = text.match(/https?:\/\/[^\s<>"'`，。！？、；]+/g) || [];
    for (const raw of matches) {
        const url = raw.replace(/[),.;!?，。！？、]+$/, "");
        try {
            const parsed = new URL(url);
            const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
            if (XHS_HOSTS.some(root => host === root || host.endsWith("." + root))) return url;
        } catch { /* skip */ }
    }
    return "";
}

/** 抓取笔记数据。失败抛错（含可读原因）。 */
export async function fetchXhsNote(url: string, signal?: AbortSignal): Promise<XhsNoteData> {
    const res = await fetch("/api/xhs/card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal,
    });
    const data = await res.json().catch(() => null) as { ok?: boolean; note?: XhsNoteData; error?: string } | null;
    if (!res.ok || !data?.ok || !data.note) {
        throw new Error(data?.error || `抓取失败（HTTP ${res.status}）`);
    }
    return data.note;
}

/** 代理下载图片转 data URL。失败返回 null（不阻塞卡片展示）。 */
export async function fetchXhsImagesAsDataUrls(
    urls: string[],
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
): Promise<Array<{ url: string; dataUrl: string; mime: string }>> {
    if (urls.length === 0) return [];
    const res = await fetch("/api/xhs/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls }),
        signal,
    });
    const data = await res.json().catch(() => null) as { ok?: boolean; images?: Array<{ url: string; base64: string; mime: string }>; error?: string } | null;
    if (!res.ok || !data?.ok || !Array.isArray(data.images)) {
        onProgress?.(urls.length, urls.length);
        return [];
    }
    const out: Array<{ url: string; dataUrl: string; mime: string }> = [];
    for (let i = 0; i < data.images.length; i += 1) {
        const img = data.images[i];
        if (img?.base64) {
            out.push({ url: img.url, dataUrl: `data:${img.mime || "image/jpeg"};base64,${img.base64}`, mime: img.mime || "image/jpeg" });
        }
        onProgress?.(i + 1, urls.length);
    }
    return out;
}

/** 把笔记数据格式化成给 LLM 看的结构化文本（标题/正文/作者/互动/评论）。 */
export function formatXhsNoteForPrompt(note: XhsNoteData): string {
    const lines = [
        `【用户分享了一条小红书${note.noteType === "video" ? "视频" : "笔记"}】`,
        `标题：${note.title}`,
        `作者：${note.author}`,
    ];
    if (note.desc.trim()) lines.push(`正文：${note.desc.trim()}`);
    lines.push(`配图 ${note.imageCount} 张，点赞 ${note.likedCount}，评论 ${note.commentCount}，收藏 ${note.collectedCount}`);
    if (note.comments.length > 0) {
        lines.push(`热门评论：${note.comments.slice(0, 3).map(c => `${c.user}：${c.content}`).join("；")}`);
    }
    lines.push(`原链接：${note.url}`);
    return lines.join("\n");
}
