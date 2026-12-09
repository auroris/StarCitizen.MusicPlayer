// @ts-check
import { Reader } from "./bank-reader.js";
import { SETTINGS_HEADER } from "./bank-layout.js";
/** @import { GameSyncSettings, Id, ParameterRamp, StateGroupSettings, SwitchGroupSettings } from "../types/catalog.js" */

// Init.bnk STMG: the project-wide defaults that drive runtime mixing.
/** @param {Buffer} bytes @returns {Omit<GameSyncSettings, "names">} */
export function parseSettings(bytes) {
  const r = new Reader(bytes),
    /** @type {Record<Id, StateGroupSettings>} */
    stateGroups = {},
    /** @type {Record<Id, SwitchGroupSettings>} */
    switchGroups = {},
    /** @type {Record<Id, number>} */
    parameters = {};
  r.skip(SETTINGS_HEADER);
  r.list(r.u32(), () => {
    const id = r.id(),
      transitionMs = r.u32();
    stateGroups[id] = {
      transitionMs,
      transitions: r.list(r.u32(), () => /** @type {[Id, Id, number]} */ ([r.id(), r.id(), r.u32()])),
    };
  });
  // A switch group can follow a game parameter: each point names the switch
  // that takes over from that parameter value upwards.
  r.list(r.u32(), () => {
    const id = r.id(),
      parameter = r.id();
    r.skip(1);
    const points = r.list(r.u32(), () => {
      const point = [
        r.bytes.readFloatLE(r.pos),
        r.bytes.readUInt32LE(r.pos + 4),
      ];
      r.skip(12);
      return /** @type {[number, Id]} */ ([point[0], String(point[1])]);
    });
    if (points.length) switchGroups[id] = { parameter, points };
  });
  // A game parameter's default, then its interpolation: slew rate (units
  // per second) or filtering over time (seconds), rising and falling.
  /** @type {Record<Id, ParameterRamp>} */
  const ramps = {};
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
