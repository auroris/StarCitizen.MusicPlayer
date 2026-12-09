import { Reader } from "./bank-reader.ts";
import { SETTINGS_HEADER } from "./bank-layout.ts";
import type { GameSyncSettings, Id, ParameterRamp, StateGroupSettings, SwitchGroupSettings } from "../types/catalog.d.ts";

// Init.bnk STMG: the project-wide defaults that drive runtime mixing.
export function parseSettings(bytes: Buffer): Omit<GameSyncSettings, "names"> {
  const r = new Reader(bytes),
    stateGroups: Record<Id, StateGroupSettings> = {},
    switchGroups: Record<Id, SwitchGroupSettings> = {},
    parameters: Record<Id, number> = {};
  r.skip(SETTINGS_HEADER);
  r.list(r.u32(), () => {
    const id = r.id(),
      transitionMs = r.u32();
    stateGroups[id] = {
      transitionMs,
      transitions: r.list(r.u32(), () => [r.id(), r.id(), r.u32()]),
    };
  });
  // A switch group can follow a game parameter: each point names the switch
  // that takes over from that parameter value upwards.
  r.list(r.u32(), () => {
    const id = r.id(),
      parameter = r.id();
    r.skip(1);
    const points = r.list(r.u32(), () => {
      const point: [number, Id] = [r.f32(), r.id()];
      r.skip(4);
      return point;
    });
    if (points.length) switchGroups[id] = { parameter, points };
  });
  // A game parameter's default, then its interpolation: slew rate (units
  // per second) or filtering over time (seconds), rising and falling.
  const ramps: Record<Id, ParameterRamp> = {};
  r.list(r.u32(), () => {
    const id = r.id();
    parameters[id] = r.bytes.readFloatLE(r.pos);
    const type = ["None", "SlewRate", "FilteringOverTime"][r.bytes.readUInt32LE(r.pos + 4)];
    if (type === "SlewRate" || type === "FilteringOverTime")
      ramps[id] = { type, up: r.bytes.readFloatLE(r.pos + 8), down: r.bytes.readFloatLE(r.pos + 12) };
    r.skip(17);
  });
  return { stateGroups, switchGroups, parameters, ...(Object.keys(ramps).length && { ramps }) };
}
