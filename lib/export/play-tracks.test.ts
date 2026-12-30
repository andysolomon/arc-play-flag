/*
 * A play written out for a chart tool that draws how players and the ball moved
 * (arc-sport-chart's "tracks"). No screen reaches this export, so it is tested alone.
 * The ways it could fail were written down before the code, and each test below names
 * the one it catches:
 *
 *  1. Motion before the snap is dropped: the player jumps to where they are at the snap,
 *     or the chart does not say when the snap is.
 *  2. The field is mirrored or upside down. The designer counts depth as positive into the
 *     backfield, the chart as positive downfield, so a slipped sign sends the offense
 *     backwards, and a swapped axis puts a player split right on the left.
 *  3. A player who never moves is left out, and the picture shows four on offense.
 *  4. A play whose length is not a whole number of steps loses its last step, and every
 *     route stops short of where the playback ends it.
 *  5. A route runs past the ground the chart is given, or the ground is drawn at some other
 *     field's width (the 11-a-side 53 1/3 yards) and not this one's 30.
 *  6. A defensive call gets a ball, though no picture of one has it, or an offensive play
 *     gets none, or the ball is on a side.
 *  7. The other team is drawn on a play whose pictures leave it out, or is left out of one
 *     that includes it, or a defender is put on the offense's side.
 *  8. A play nobody moves in becomes a chart of players standing still while the ball is
 *     snapped.
 *  9. A play spotted near their goal is drawn with open grass ahead: no goal line, no end
 *     line.
 * 10. A long play (a long motion before the snap) has more steps on one track than the
 *     chart tool takes.
 * 11. The export rolls the dice the ▶ button rolls, so one play gives a different file each
 *     time and the ball does not always go to the starred read.
 * 12. A defensive call's man defenders stand still, because the offense its pictures leave
 *     out was dropped before the playback was planned and they had nobody to follow.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { losOf } from "@/lib/play/field";
import { MIN_DEPTH, ybv } from "@/lib/play/geometry";
import { ballAt, buildMotion, positionsAt, type Motion } from "@/lib/play/motion";
import { centre } from "@/lib/play/roles";
import { defaults } from "@/lib/play/routes";
import type { Pair, Player, Route, SavedPlay } from "@/lib/play/types";
import { artDepth } from "@/lib/render/play-svg";
import { playShow } from "./numbered";
import { MOST_TRACK_POINTS, playTracksFileName, playTracksSource, type PlayTrack, type PlayTracksSource } from "./play-tracks";

/** The default formation, with routes (and anything else) on the players named. */
function playOf(routes: Record<string, Route>, more: Partial<SavedPlay> = {}, players: Record<string, Partial<Player>> = {}): SavedPlay {
  return {
    id: "play-tracks", name: "Tracks fixture", notes: "", side: "offense",
    players: defaults().map((p) => ({ ...p, route: routes[p.id] ?? null, ...players[p.id] })),
    ...more,
  };
}

/** The playback the export is held to: the teaching one, laid out against the play's own picture. */
function motionOf(play: SavedPlay): Motion {
  return buildMotion(play.players, ybv(artDepth(play.players, null, playShow(play), MIN_DEPTH, losOf(play))));
}

function sourceOf(play: SavedPlay): PlayTracksSource {
  const source = playTracksSource(play);
  if (!source) throw new Error("The play has no tracks.");
  return source;
}

function trackOf(source: PlayTracksSource, label: string): PlayTrack {
  const track = source.tracks.find((each) => each.label === label);
  if (!track) throw new Error(`No track is labelled ${label}.`);
  return track;
}

function first(track: PlayTrack) {
  const point = track.points[0];
  if (!point) throw new Error("The track has no points.");
  return point;
}

function last(track: PlayTrack) {
  const point = track.points.at(-1);
  if (!point) throw new Error("The track has no points.");
  return point;
}

function ballOf(source: PlayTracksSource): PlayTrack {
  const balls = source.tracks.filter((track) => track.ball);
  expect(balls).toHaveLength(1);
  const ball = balls[0];
  if (!ball) throw new Error("The play has no ball.");
  return ball;
}

const GO = playOf({ o3: { type: "go" } });

describe("a play as tracks", () => {
  test("1. starts with the motion before the snap, and says when the snap is", () => {
    // Z, behind the quarterback's right, comes across to his left before the snap
    const play = playOf({ o3: { type: "go" } }, {}, { o5: { preSnap: { pts: [[9, 5]] } } });
    const m = motionOf(play);
    const snap = m.preSnapFor ?? 0;
    expect(snap).toBeGreaterThan(1);

    const source = sourceOf(play);
    const times = source.tracks.flatMap((track) => track.points.map((point) => point.t));
    expect(Math.min(...times)).toBe(0);
    const z = trackOf(source, "Z");
    expect(first(z)).toEqual({ t: 0, x: -5, y: 19 });
    // set by the snap, and still there at the end
    expect(z.points.find((point) => point.y === 9)?.t).toBeLessThanOrEqual(snap + 0.1);
    expect(last(z)).toEqual({ t: source.duration, x: -5, y: 9 });
    // nobody else moves until the ball is snapped
    const x = trackOf(source, "X");
    expect(first(x)).toEqual({ t: 0, x: -1, y: 3 });
    expect(x.points[1]?.t).toBeGreaterThan(snap - 0.1);
    expect(x.points[1]).toMatchObject({ x: -1, y: 3 });
    expect(source.note).toContain(`The snap is at ${snap.toFixed(1)} s.`);
    // with nothing before the snap there is nothing to say about it
    expect(sourceOf(GO).note).not.toContain("snap");
  });

  test("2. keeps a player split right on the right, with the offense going up the page", () => {
    const source = sourceOf(playOf({ o3: { type: "go" }, o4: { type: "go" } }));
    expect(source.surface).toBe("plane");
    expect(source.orient).toBe("up");
    // across runs from the sideline on the offense's left, where the designer's own x starts
    const left = trackOf(source, "X"), right = trackOf(source, "Y");
    expect(first(left)).toEqual({ t: 0, x: -1, y: 3 });
    expect(first(right)).toEqual({ t: 0, x: -1, y: 27 });
    expect(first(trackOf(source, "QB"))).toEqual({ t: 0, x: -5, y: 15 });
    // a go route is straight downfield: past the line of scrimmage, never across
    for (const wide of [left, right]) {
      expect(last(wide).x).toBeGreaterThan(10);
      expect(last(wide).y).toBe(first(wide).y);
    }
  });

  test("3. draws a player who never moves, once", () => {
    const source = sourceOf(GO);
    expect(source.tracks.filter((track) => !track.ball)).toHaveLength(5);
    expect(trackOf(source, "C").points).toEqual([{ t: 0, x: -1, y: 15 }]);
    // a tag the coach wiped is no label, and the player is still drawn
    const untagged = sourceOf(playOf({ o3: { type: "go" } }, {}, { o1: { label: " " } }));
    expect(untagged.tracks.filter((track) => !track.ball)).toHaveLength(5);
    expect(untagged.tracks.filter((track) => !track.ball && track.label === undefined)).toHaveLength(1);
  });

  test("4. ends every player where the playback ends them, whatever its length", () => {
    const m = motionOf(GO);
    // the fixture is only a test of this when the play does not end on a step
    expect(Math.round(m.dur * 1000) % 100).not.toBe(0);
    const source = sourceOf(GO);
    expect(source.duration).toBe(Math.round(m.dur * 1000) / 1000);
    const end = positionsAt(m, GO.players, m.dur).o3;
    if (!end) throw new Error("X is not in the playback.");
    const x = last(trackOf(source, "X"));
    expect(x.t).toBe(source.duration);
    expect(x.x).toBeCloseTo(-end.y, 2);
    expect(x.y).toBeCloseTo(end.x, 2);
    for (const track of source.tracks) expect(last(track).t).toBeLessThanOrEqual(source.duration);
  });

  test("5. gives the chart this field's width, and ground that holds every step in whole fives", () => {
    const deep: Pair[] = [[3, -27]];
    const source = sourceOf(playOf({ o3: { type: "custom", pts: deep } }));
    const [from, to] = source.plane.x;
    expect(source.plane.y).toEqual([0, 30]);
    expect(source.plane.unit).toBe("yd");
    expect(source.plane.tick).toBe(5);
    for (const track of source.tracks) {
      for (const point of track.points) {
        expect(point.x).toBeGreaterThanOrEqual(from);
        expect(point.x).toBeLessThanOrEqual(to);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeLessThanOrEqual(30);
      }
    }
    expect(Math.abs(from % 5)).toBe(0);
    expect(Math.abs(to % 5)).toBe(0);
    // the quarterback is 5 yards behind the line, and X ends 27 past it
    expect(from).toBeLessThanOrEqual(-5);
    expect(last(trackOf(source, "X")).x).toBe(27);
    expect(to).toBeGreaterThanOrEqual(27);
    expect(source.plane.lines[0]).toEqual({ x: 0, label: "Line of scrimmage" });
  });

  test("6. has one ball on an offensive play, on no side, and none on a defensive call", () => {
    const m = motionOf(GO);
    const source = sourceOf(GO);
    const ball = ballOf(source);
    expect(ball.side).toBeUndefined();
    expect(ball.label).toBeUndefined();
    // it starts under the centre and ends with whoever the playback gives it to
    const snapper = centre(GO.players);
    if (!snapper) throw new Error("The play has no centre.");
    expect(first(ball)).toEqual({ t: 0, x: -snapper.y, y: snapper.x });
    const end = ballAt(m, positionsAt(m, GO.players, m.dur), m.dur);
    if (!end) throw new Error("The playback has no ball.");
    expect(last(ball).x).toBeCloseTo(-end.y, 2);
    expect(last(ball).y).toBeCloseTo(end.x, 2);
    expect(m.receiver).toBe("o3");
    expect(last(ball)).toEqual(last(trackOf(source, "X")));

    // a defensive call's cards never draw the ball, with the offense on them or without
    const call = { o3: { type: "go" }, d5: { type: "zoneDeep" } } as const;
    expect(sourceOf(playOf(call, { side: "defense" })).tracks.some((track) => track.ball)).toBe(false);
    expect(sourceOf(playOf(call, { side: "defense", artShadow: true })).tracks.some((track) => track.ball)).toBe(false);
  });

  test("7. draws the teams the play's pictures draw, each on its own side", () => {
    const routes = { o3: { type: "go" }, d5: { type: "zoneDeep" } } as const;
    const offense = sourceOf(playOf(routes));
    expect(offense.sides).toEqual([{ id: "O", name: "Offense" }]);
    expect(offense.tracks.filter((track) => !track.ball).map((track) => track.label)).toEqual(["C", "QB", "X", "Y", "Z"]);
    expect(offense.tracks.filter((track) => !track.ball).every((track) => track.side === "O")).toBe(true);

    const both = sourceOf(playOf(routes, { artShadow: true }));
    expect(both.sides).toEqual([{ id: "O", name: "Offense" }, { id: "D", name: "Defense" }]);
    expect(both.tracks.filter((track) => !track.ball)).toHaveLength(10);
    expect(trackOf(both, "X").side).toBe("O");
    expect(trackOf(both, "S").side).toBe("D");

    const defense = sourceOf(playOf(routes, { side: "defense" }));
    expect(defense.sides).toEqual([{ id: "D", name: "Defense" }]);
    expect(defense.tracks.map((track) => track.label)).toEqual(["LC", "LB", "R", "RC", "S"]);
    expect(defense.tracks.every((track) => track.side === "D")).toBe(true);
  });

  test("8. has nothing to give for a play nobody on it moves in", () => {
    // a bare formation: only the snap moves
    expect(playTracksSource(playOf({}))).toBeUndefined();
    // a defensive call whose only route is on the offense its pictures leave out
    expect(playTracksSource(playOf({ o3: { type: "go" } }, { side: "defense" }))).toBeUndefined();
    // nobody on the play at all
    expect(playTracksSource({ ...GO, players: [] })).toBeUndefined();
  });

  test("9. marks their goal line and end line when the ball is spotted near them", () => {
    // from their 5: the goal line is 5 yards on, the end line 15
    const source = sourceOf(playOf({ o3: { type: "go" } }, { los: 35 }));
    expect(source.plane.lines).toEqual([
      { x: 0, label: "Line of scrimmage" },
      { x: 5, label: "Goal line" },
      { x: 15, label: "End line" },
    ]);
    expect(source.plane.x[1]).toBeGreaterThanOrEqual(15);
    expect(source.note).toContain("5 yards from their goal line");
    // from the drive start they are 40 and 50 yards on, off this chart, and it does not reach for them
    const start = sourceOf(GO);
    expect(start.plane.lines).toEqual([{ x: 0, label: "Line of scrimmage" }]);
    expect(start.plane.x[1]).toBeLessThan(40);
    expect(start.note).not.toContain("goal line");
  });

  test("10. keeps a long play inside the steps the chart tool takes", () => {
    // Z jogs sideline to sideline thirty times before the snap: over two minutes at the designer's speed
    const laps: Pair[] = Array.from({ length: 30 }, (_, i): Pair => [i % 2 === 0 ? 2 : 28, 5]);
    const play = playOf({ o3: { type: "go" } }, {}, { o5: { preSnap: { pts: laps } } });
    const m = motionOf(play);
    expect(m.dur / 0.1).toBeGreaterThan(MOST_TRACK_POINTS);
    const source = sourceOf(play);
    for (const track of source.tracks) expect(track.points.length).toBeLessThanOrEqual(MOST_TRACK_POINTS);
    // and Z is still followed all the way: more than a point a lap, and to the end
    expect(trackOf(source, "Z").points.length).toBeGreaterThan(laps.length * 2);
    expect(last(trackOf(source, "X")).t).toBe(source.duration);
    expect(source.duration).toBe(Math.round(m.dur * 1000) / 1000);
  });

  test("11. plays the play as drawn every time: the ball goes to the starred read, with no dice", () => {
    const play = playOf({ o3: { type: "go" }, o4: { type: "post", primary: true }, o5: { type: "flat" } });
    const dice = spyOn(Math, "random");
    try {
      const source = sourceOf(play);
      expect(sourceOf(play)).toEqual(source);
      expect(dice).not.toHaveBeenCalled();
      expect(last(ballOf(source))).toEqual(last(trackOf(source, "Y")));
    } finally {
      dice.mockRestore();
    }
  });

  test("12. has a man defender follow a receiver the play's pictures leave out", () => {
    const play = playOf({ o3: { type: "go" }, d1: { type: "man", target: "o3" } }, { side: "defense" });
    const m = motionOf(play);
    const source = sourceOf(play);
    expect(source.tracks.some((track) => track.label === "X")).toBe(false);
    const corner = trackOf(source, "LC");
    const end = positionsAt(m, play.players, m.dur).d1;
    if (!end) throw new Error("The corner is not in the playback.");
    expect(last(corner).x).toBeCloseTo(-end.y, 2);
    expect(last(corner).y).toBeCloseTo(end.x, 2);
    // downfield after X, well past the 5 yards off the line where the corner lined up
    expect(first(corner)).toEqual({ t: 0, x: 5, y: 3 });
    expect(last(corner).x).toBeGreaterThan(10);
  });

  test("writes a play as plain JSON, named for its file", () => {
    const play = playOf(
      { o3: { type: "go", primary: true }, o4: { type: "post" }, d1: { type: "zoneDeep" }, d4: { type: "zoneDeep" }, d2: { type: "man", target: "o3" }, d3: { type: "blitz" } },
      { name: "Otter Cover Two", artShadow: true },
    );
    const source = sourceOf(play);
    expect(JSON.parse(JSON.stringify(source))).toEqual(source);
    expect(source.chart).toBe("tracks");
    expect(source.title).toBe("Otter Cover Two");
    expect(source.tracks.filter((track) => !track.ball)).toHaveLength(10);
    expect(sourceOf({ ...play, name: "" }).title).toBe("Play");
    expect(playTracksFileName("Otter Cover Two")).toBe("otter-cover-two-tracks.json");
    expect(playTracksFileName("  ")).toBe("play-tracks.json");
  });
});
