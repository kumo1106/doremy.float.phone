"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 用户发小红书链接 → 抓取后的笔记预览卡。
 * 状态机：loading（骨架屏）→ ready（真实卡片）/ error（抓取失败降级）。
 * 骨架屏与真实卡片同尺寸，加载期间显示脉动占位 + 进度文字。
 */
type XhsPreviewState =
    | { kind: "loading"; message: string }
    | { kind: "error"; message: string }
    | { kind: "ready" };

type XhsNote = {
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

type XhsShareBubbleProps = {
    url: string;
    note?: XhsNote;          // 已抓取成功的数据（消息落库时带上）
    error?: string;          // 抓取失败的原因
    loading?: boolean;       // 是否仍在加载（骨架屏）
    loadingLabel?: string;   // 骨架屏进度文案（如"正在加载图片 2/5…"）
    onRetry?: () => void;
};

function formatCount(n: number): string {
    if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return String(n);
}

function SkeletonCard() {
    return (
        <div className="chat-xhs-card chat-xhs-card--skeleton" aria-busy="true">
            <div className="chat-xhs-card-head">
                <span className="chat-xhs-card-mark">RED</span>
                <span className="chat-xhs-card-skel chat-xhs-card-skel--text" style={{ width: 70 }} />
            </div>
            <div className="chat-xhs-card-body">
                <div className="chat-xhs-card-cover chat-xhs-card-skel--cover" />
                <div className="chat-xhs-card-info">
                    <div className="chat-xhs-card-skel chat-xhs-card-skel--title" />
                    <div className="chat-xhs-card-skel chat-xhs-card-skel--line" />
                    <div className="chat-xhs-card-skel chat-xhs-card-skel--line" style={{ width: "70%" }} />
                </div>
            </div>
            <div className="chat-xhs-card-footer chat-xhs-card-skel--text" style={{ width: 90 }} />
        </div>
    );
}

export function XhsNoteShareBubble({ url, note, error, loading, loadingLabel, onRetry }: XhsShareBubbleProps) {
    const [imageUrl, setImageUrl] = useState<string>("");

    useEffect(() => {
        let cancelled = false;
        const first = note?.images?.[0];
        if (!first) { setImageUrl(""); return; }
        // 封面直接用原图 URL（浏览器可直连 CDN 图片，仅文本抓取需要服务端）
        setImageUrl(first);
        return () => { cancelled = true; };
    }, [note?.images]);

    if (loading || !note) {
        return (
            <div className="chat-xhs-card-wrap">
                {loading ? (
                    <div className="chat-xhs-card chat-xhs-card--loading">
                        {loadingLabel ? (
                            <div className="chat-xhs-card-loading-text">📕 {loadingLabel}</div>
                        ) : (
                            <SkeletonCard />
                        )}
                    </div>
                ) : error ? (
                    <div className="chat-xhs-card chat-xhs-card--error">
                        <div className="chat-xhs-card-error-title">小红书笔记读取失败</div>
                        <div className="chat-xhs-card-error-desc">{error}</div>
                        <div className="chat-xhs-card-error-actions">
                            <a href={url} target="_blank" rel="noreferrer" className="chat-xhs-card-error-link">打开原链接</a>
                            {onRetry && (
                                <button type="button" className="chat-xhs-card-error-retry" onClick={onRetry}>重试</button>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="chat-xhs-card chat-xhs-card--error">
                        <div className="chat-xhs-card-error-title">无法展示笔记卡片</div>
                        <a href={url} target="_blank" rel="noreferrer" className="chat-xhs-card-error-link">打开原链接</a>
                    </div>
                )}
            </div>
        );
    }

    const isVideo = note.noteType === "video";
    return (
        <div className="chat-xhs-card chat-xhs-card--ready">
            <a href={note.url || url} target="_blank" rel="noreferrer" className="chat-xhs-card-link-wrap">
                <div className="chat-xhs-card-head">
                    <span className="chat-xhs-card-mark">RED</span>
                    <span>{isVideo ? "小红书视频" : "小红书笔记"}</span>
                </div>
                <div className="chat-xhs-card-body">
                    <div className="chat-xhs-card-cover">
                        {imageUrl ? <img src={imageUrl} alt="" loading="lazy" /> : <span>{isVideo ? "▶" : "小"}</span>}
                        {note.imageCount > 1 && (
                            <span className="chat-xhs-card-cover-badge">🖼 {note.imageCount}</span>
                        )}
                    </div>
                    <div className="chat-xhs-card-info">
                        <div className="chat-xhs-card-title">{note.title}</div>
                        <div className="chat-xhs-card-desc">{note.desc || note.title}</div>
                        <div className="chat-xhs-card-author">{note.author}</div>
                        <div className="chat-xhs-card-stats">
                            <span>👍 {formatCount(note.likedCount)}</span>
                            <span>💬 {formatCount(note.commentCount)}</span>
                            <span>⭐ {formatCount(note.collectedCount)}</span>
                        </div>
                    </div>
                </div>
                {note.comments.length > 0 && (
                    <div className="chat-xhs-card-comments">
                        {note.comments.slice(0, 2).map((c, i) => (
                            <div className="chat-xhs-card-comment" key={i}>
                                <span className="chat-xhs-card-comment-user">{c.user}：</span>
                                <span className="chat-xhs-card-comment-text">{c.content}</span>
                            </div>
                        ))}
                    </div>
                )}
                <div className="chat-xhs-card-footer">
                    <span>小红书</span>
                    <span className="chat-xhs-card-footer-right">点击查看原文 ↗</span>
                </div>
            </a>
        </div>
    );
}
