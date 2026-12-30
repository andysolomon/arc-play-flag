import { END_ZONE_YARDS, LOS_YARD, losOf, toGo } from "@/lib/play/field";
import { FIELD_YARDS, MIN_DEPTH, ybv } from "@/lib/play/geometry";
import { ballAt, buildMotion, positionsAt } from "@/lib/play/motion";
import { SPEED } from "@/lib/play/routes";
import { kebab } from "@/lib/play/storage";
import type { Pt, SavedPlay, Team } from "@/lib/play/types";
import { artDepth } from "@/lib/render/play-svg";
import { playShow } from "./numbered";

/*
 * A play as a "tracks" chart source: where each player and the ball is at each moment of the
 * designer's own playback, as one JSON object. The arc-sport-chart tool (andysolomon/arc-skills)
 * draws that as a picture, a page that plays, or a film. Nothing is drawn here, and no screen
 * offers this yet.
 *
 * The playback is the teaching one (lib/play/motion.ts): the play as drawn, the ball to the starred
 * read, no dice, so one play always gives the same file. It is laid out against the play's own
 * picture, the card a thumbnail shows, and never against a screen's shape. The chart shows the
 * teams the play's pictures show (lib/export/numbered.ts) and, as its cards do, the ball only on
 * an offensive play.
 *
 * The ground is a plain rectangle measured from the line of scrimmage, the way a play is stored:
 * the field's own 30 yards across, and along it as far as the play goes, with their goal line and
 * end line marked when the ball is spotted near enough for them to be on it. The designer counts
 * depth as positive into the backfield; the chart counts it positive downfield.
 */

/** How far apart the moments are, when the play is short enough to allow it. */
export const PLAY_TRACKS_STEP_MS = 100;

/** The chart tool takes this many points on one track. */
export const MOST_TRACK_POINTS = 600;

/** Grass shown beyond the deepest and the shallowest player. */
const MARGIN_YARDS = 2;

/** The ground's ends, and its lines, fall on whole fives. */
const TICK_YARDS = 5;

export type PlayTrackSide = "O" | "D";

export interface PlayTrackPoint {
  /** Seconds from the start of the playback, which is before the snap when there is motion. */
  readonly t: number;
  /** Yards past the line of scrimmage, below zero behind it. */
  readonly x: number;
  /** Yards from the sideline on the offense's left. */
  readonly y: number;
}

export interface PlayTrack {
  readonly side?: PlayTrackSide;
  readonly label?: string;
  readonly ball?: true;
  readonly points: readonly PlayTrackPoint[];
}

export interface PlayTracksSource {
  readonly chart: "tracks";
  readonly title: string;
  readonly note: string;
  readonly surface: "plane";
  /** The offense goes up the page, as the designer draws it. */
  readonly orient: "up";
  readonly plane: {
    readonly x: readonly [number, number];
    readonly y: readonly [number, number];
    readonly unit: "yd";
    readonly tick: number;
    readonly lines: readonly { readonly x: number; readonly label: string }[];
  };
  readonly duration: number;
  readonly sides: readonly { readonly id: PlayTrackSide; readonly name: string }[];
  readonly tracks: readonly PlayTrack[];
}

const SIDES: Readonly<Record<Team, PlayTrackSide>> = { offense: "O", defense: "D" };
const SIDE_NAMES: Readonly<Record<PlayTrackSide, string>> = { O: "Offense", D: "Defense" };

/** A hundredth of a yard is a third of an inch, and keeps the file small. Never minus zero, which is not zero to a reader that checks. */
const rounded = (value: number): number => Math.round(value * 100) / 100 + 0;

/**
 * The moments to write down, in milliseconds: every step from the start to the end, and the end
 * itself, which is rarely on a step. A play too long for the chart tool's limit is stepped more coarsely.
 */
function sampleTimes(endMs: number): readonly number[] {
  const stepMs = Math.max(PLAY_TRACKS_STEP_MS, Math.ceil(endMs / (MOST_TRACK_POINTS - 2)));
  const times: number[] = [];
  for (let atMs = 0; atMs < endMs; atMs += stepMs) times.push(atMs);
  times.push(endMs);
  return times;
}

const samePlace = (a: PlayTrackPoint, b: PlayTrackPoint): boolean => a.x === b.x && a.y === b.y;

/**
 * A player standing still needs no point for each moment they stand there: only the moments they
 * stop and start, or one point if they never move.
 */
function withoutStandingStill(points: readonly PlayTrackPoint[]): readonly PlayTrackPoint[] {
  const start = points[0];
  if (!start) return points;
  if (points.every((point) => samePlace(point, start))) return [start];
  return points.filter((point, i) => {
    const before = points[i - 1], after = points[i + 1];
    return !before || !after || !samePlace(point, before) || !samePlace(point, after);
  });
}

/**
 * The play as tracks, or nothing when none of the players it shows moves: a chart of players
 * standing still while the ball is snapped is not a chart, and the still picture is a diagram export.
 */
export function playTracksSource(play: SavedPlay): PlayTracksSource | undefined {
  const los = losOf(play);
  const show = playShow(play);
  const shown = play.players.filter((p) => show === "both" || p.team === show);
  // planned against everyone, so a man defender follows a receiver the chart leaves out
  const m = buildMotion(play.players, ybv(artDepth(play.players, null, show, MIN_DEPTH, los)));
  const endMs = Math.round(m.dur * 1000);

  const at = (atMs: number, spot: Pt): PlayTrackPoint => ({ t: atMs / 1000, x: rounded(-spot.y), y: rounded(spot.x) });
  const byPlayer = new Map<string, PlayTrackPoint[]>(shown.map((p) => [p.id, []]));
  const ball: PlayTrackPoint[] = [];
  for (const atMs of sampleTimes(endMs)) {
    // the last moment is the playback's own end, whatever the millisecond it is written as
    const t = atMs === endMs ? m.dur : atMs / 1000;
    const spots = positionsAt(m, play.players, t);
    for (const p of shown) {
      const spot = spots[p.id];
      if (spot) byPlayer.get(p.id)?.push(at(atMs, spot));
    }
    const flying = play.side === "offense" ? ballAt(m, spots, t) : null;
    if (flying) ball.push(at(atMs, flying));
  }

  const tracks: PlayTrack[] = shown.map((p) => {
    const label = p.label.trim();
    return { side: SIDES[p.team], ...(label ? { label } : {}), points: withoutStandingStill(byPlayer.get(p.id) ?? []) };
  });
  if (!tracks.some((track) => track.points.length > 1)) return undefined;
  if (ball.length > 0) tracks.push({ ball: true, points: withoutStandingStill(ball) });

  const every = tracks.flatMap((track) => track.points);
  const depths = every.map((point) => point.x), across = every.map((point) => point.y);
  const from = Math.floor((Math.min(0, ...depths) - MARGIN_YARDS) / TICK_YARDS) * TICK_YARDS;
  const to = Math.ceil((Math.max(0, ...depths) + MARGIN_YARDS) / TICK_YARDS) * TICK_YARDS;
  const goal = toGo(los);
  const marks = [{ x: goal, label: "Goal line" }, { x: goal + END_ZONE_YARDS, label: "End line" }];

  const used = new Set(tracks.map((track) => track.side));
  const snapAt = m.preSnapFor ?? 0;
  const snap = snapAt > 0 ? ` The snap is at ${snapAt.toFixed(1)} s.` : "";
  const spot = los === LOS_YARD ? "" : ` The ball is ${String(goal)} yards from their goal line.`;

  return {
    chart: "tracks",
    title: play.name || "Play",
    note: "From Flag Football Play Designer. Yards from the line of scrimmage, the offense going up the page. " +
      `Timed as the designer plays it back, routes run at ${String(SPEED)} yards a second.${snap}${spot}`,
    surface: "plane",
    orient: "up",
    plane: {
      x: [from, to],
      // a player a stored play puts past a sideline is still on the picture
      y: [Math.min(0, Math.floor(Math.min(...across))), Math.max(FIELD_YARDS, Math.ceil(Math.max(...across)))],
      unit: "yd",
      tick: TICK_YARDS,
      lines: [{ x: 0, label: "Line of scrimmage" }, ...marks.filter((mark) => mark.x <= to)],
    },
    duration: endMs / 1000,
    sides: (["O", "D"] as const).filter((id) => used.has(id)).map((id) => ({ id, name: SIDE_NAMES[id] })),
    tracks,
  };
}

/** The file a play's tracks are saved as, kebab-cased as every export's file is. */
export function playTracksFileName(playName: string): string {
  return `${kebab(playName)}-tracks.json`;
}
