"use client";

import {
  Bookmark,
  Camera,
  Heart,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  MoreVertical,
  Music2,
  Repeat2,
  Search,
  Send,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import type { ReactNode } from "react";
import type { FrameRect, Platform, SafeInsets } from "@/lib/catalog";
import { cueAt, type Captions } from "@/lib/captions";
import { captionBand, safeRect } from "@/lib/safe-zones";
import { cx } from "./ui";

/**
 * The video judged where it will live: a 9:16 phone screen, the platform's own UI on
 * top (generic shapes, not the apps' artwork), its safe area, and the captions.
 * The UI is drawn inside `platform.chrome`, the same rects the safe-zone tests check.
 */
export function PhoneFrame({
  children,
  platform,
  showUi,
  showSafe,
  captions,
  captionInsets,
  time,
  handle,
  caption,
}: {
  children: ReactNode;
  platform: Platform;
  showUi: boolean;
  showSafe: boolean;
  captions: Captions | null;
  captionInsets: SafeInsets;
  time: number;
  handle: string;
  caption: string;
}) {
  const cue = captions ? cueAt(captions.cues, time) : null;
  const band = captionBand(captionInsets);
  return (
    <div className="relative mx-auto w-[min(300px,78vw)] rounded-[2.6rem] border-[9px] border-[#0b0a09] bg-black shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] ring-1 ring-line-strong">
      <div className="relative aspect-[9/16] overflow-hidden rounded-[1.9rem] bg-sunk">
        {children}
        {showSafe && <SafeOverlay insets={platform.safe} label={platform.name} />}
        {showUi && <PlatformUi platform={platform} handle={handle} caption={caption} />}
        {captions && (
          <div className="pointer-events-none absolute flex items-end justify-center" style={pos(band)}>
            {cue && (
              <p key={cue.start} className="caption-pop max-w-full text-center text-[17px] font-extrabold leading-tight tracking-tight text-white [paint-order:stroke] [-webkit-text-stroke:5px_rgba(0,0,0,0.85)]">
                {cue.words.map((w, i) => (
                  <span key={i} className={cx(time >= w.start && "text-[#ffe066]")}>
                    {i > 0 ? " " : ""}
                    {w.text}
                  </span>
                ))}
              </p>
            )}
          </div>
        )}
        {/* Camera island */}
        <div aria-hidden className="absolute left-1/2 top-2 h-[18px] w-[76px] -translate-x-1/2 rounded-full bg-black" />
      </div>
    </div>
  );
}

const pos = (r: FrameRect) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

function SafeOverlay({ insets, label }: { insets: SafeInsets; label: string }) {
  const r = safeRect(insets);
  const shade = "absolute bg-black/55";
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className={shade} style={{ left: 0, top: 0, right: 0, height: `${r.y * 100}%` }} />
      <div className={shade} style={{ left: 0, bottom: 0, right: 0, height: `${insets.bottom * 100}%` }} />
      <div className={shade} style={{ left: 0, top: `${r.y * 100}%`, width: `${r.x * 100}%`, height: `${r.h * 100}%` }} />
      <div className={shade} style={{ right: 0, top: `${r.y * 100}%`, width: `${insets.right * 100}%`, height: `${r.h * 100}%` }} />
      <div className="absolute border border-dashed border-white/80" style={pos(r)}>
        <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">Safe area · {label}</span>
      </div>
    </div>
  );
}

const icon = "size-6 shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]";
const text = "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]";

/** Places a block on the rect the platform's chrome occupies. */
function At({ rect, className, children }: { rect: FrameRect; className?: string; children: ReactNode }) {
  return (
    <div className={cx("absolute", className)} style={pos(rect)}>
      {children}
    </div>
  );
}

/** The right-hand action rail: icons only, stacked from the bottom of its rect. */
function Rail({ rect, children }: { rect: FrameRect; children: ReactNode }) {
  return (
    <At rect={rect} className="flex flex-col items-center justify-end gap-3.5 text-white">
      {children}
    </At>
  );
}

function PlatformUi({ platform, handle, caption }: { platform: Platform; handle: string; caption: string }) {
  const { top, rail, bottom } = platform.chrome;
  const avatar = <span className="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-white bg-raised text-[12px] font-bold text-white">{handle.slice(1, 2).toUpperCase()}</span>;
  const capLine = <p className={cx("line-clamp-2 text-[11px] leading-snug", text)}>{caption || "Your post caption"}</p>;
  if (platform.id === "tiktok") {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <At rect={top} className={cx("flex items-center justify-center gap-4 text-[12px] font-semibold", text)}>
          <span className="opacity-70">Following</span>
          <span className="border-b-2 border-white pb-0.5">For You</span>
        </At>
        <Rail rect={rail}>
          {avatar}
          <Heart className={icon} fill="white" />
          <MessageCircle className={icon} fill="white" />
          <Bookmark className={icon} fill="white" />
          <Share2 className={icon} />
        </Rail>
        <At rect={bottom} className="flex flex-col justify-end gap-1 pb-1">
          <p className={cx("text-[12px] font-bold", text)}>{handle}</p>
          {capLine}
          <p className={cx("flex items-center gap-1 text-[10.5px]", text)}>
            <Music2 className="size-3" /> original sound
          </p>
        </At>
      </div>
    );
  }
  if (platform.id === "reels") {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <At rect={top} className={cx("flex items-center justify-between text-[15px] font-bold", text)}>
          <span>Reels</span>
          <Camera className="size-5" />
        </At>
        <Rail rect={rail}>
          <Heart className={icon} />
          <MessageCircle className={icon} />
          <Send className={icon} />
          <MoreHorizontal className={icon} />
        </Rail>
        <At rect={bottom} className="flex flex-col justify-end gap-1.5 pb-1">
          <div className="flex min-w-0 items-center gap-2.5">
            {avatar}
            <span data-chrome="handle" className={cx("min-w-0 truncate pr-0.5 text-[12px] font-semibold", text)}>
              {handle.slice(1)}
            </span>
            <span data-chrome="follow" className="shrink-0 rounded-md border border-white/80 px-2 py-0.5 text-[10.5px] font-semibold text-white">
              Follow
            </span>
          </div>
          {capLine}
          <p className={cx("flex items-center gap-1 text-[10.5px]", text)}>
            <Music2 className="size-3" /> original audio
          </p>
        </At>
      </div>
    );
  }
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <At rect={top} className={cx("flex items-center justify-end gap-4", text)}>
        <Search className="size-5" />
        <MoreVertical className="size-5" />
      </At>
      <Rail rect={rail}>
        <ThumbsUp className={icon} fill="white" />
        <ThumbsDown className={icon} fill="white" />
        <MessageSquare className={icon} fill="white" />
        <Share2 className={icon} />
        <Repeat2 className={icon} />
      </Rail>
      <At rect={bottom} className="flex flex-col justify-end gap-1.5 pb-1">
        {capLine}
        <div className="flex min-w-0 items-center gap-2.5">
          {avatar}
          <span data-chrome="handle" className={cx("min-w-0 truncate pr-0.5 text-[12px] font-semibold", text)}>
            {handle}
          </span>
          <span data-chrome="follow" className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10.5px] font-semibold text-black">
            Subscribe
          </span>
        </div>
      </At>
    </div>
  );
}
