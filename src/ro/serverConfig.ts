import type { ServerConfigSnapshot, ServerMode } from './types.ts';

export interface FullServerConfig extends ServerConfigSnapshot {
  rateLimits: {
    loginWindowMs: number;
    loginMaxAttempts: number;
    wsMsgsPerSec: number;
    moveMinIntervalMs: number;
    attackBaseDelayMs: number;
  };
  sessionTtlMs: number;
  mobTickMs: number;
  dropExpireMs: number;
}

export const SERVER_CONFIGS: Record<ServerMode, FullServerConfig> = {
  'pre-renewal': {
    mode: 'pre-renewal',
    label: 'Pre-Renewal Classic (rAthena pre-re)',
    packetVer: 20120410,
    packetVerLabel: 'PACKETVER 2012-04-10 / Sakexe PACKETVER 7–9',
    clientLine: 'Sakexe Hexed (2005–2009) & Ragexe Un-Diffed (2011–2012)',
    rationale:
      'Matches the majority of original repository builds (Sakexe PACKETVER 7/9 + 2011–2012 Ragexe) and Novice -> 1st Class Prontera/Culvert/Payon progression without mixing Renewal mechanics.',
    rates: {
      baseExp: 1.0,
      jobExp: 1.0,
      itemDrop: 1.0,
      zenyDrop: 1.0,
    },
    deathPenalty: {
      expLossPct: 1,
    },
    combatRules: {
      defModel: 'pre-renewal-percentage',
      mdefModel: 'pre-renewal-percentage',
      castModel: 'pre-renewal-dex150',
      useSizeFixTable: true,
      useElementLevelTable: true,
    },
    rateLimits: {
      loginWindowMs: 5 * 60 * 1000,
      loginMaxAttempts: 30,
      wsMsgsPerSec: 40,
      moveMinIntervalMs: 40,
      attackBaseDelayMs: 360,
    },
    sessionTtlMs: 24 * 60 * 60 * 1000,
    mobTickMs: 140,
    dropExpireMs: 90 * 1000,
  },
  renewal: {
    mode: 'renewal',
    label: 'Renewal (rAthena re)',
    packetVer: 20151029,
    packetVerLabel: 'PACKETVER 2015-10-29 / XRay packet_db_ver 23',
    clientLine: 'XRay rdata.grf & RagexeRE (2015–2016)',
    rationale:
      'Preserved for RagexeRE packet tables (2015-10-29, 2016-02-03, 2016-12-26) and XRay rdata.grf clients; uses pure Renewal diminishing DEF/MDEF and VCT+FCT cast formulas.',
    rates: {
      baseExp: 1.0,
      jobExp: 1.0,
      itemDrop: 1.0,
      zenyDrop: 1.0,
    },
    deathPenalty: {
      expLossPct: 1,
    },
    combatRules: {
      defModel: 'renewal-diminishing',
      mdefModel: 'renewal-diminishing',
      castModel: 'renewal-vct-fct',
      useSizeFixTable: true,
      useElementLevelTable: true,
    },
    rateLimits: {
      loginWindowMs: 5 * 60 * 1000,
      loginMaxAttempts: 30,
      wsMsgsPerSec: 40,
      moveMinIntervalMs: 40,
      attackBaseDelayMs: 360,
    },
    sessionTtlMs: 24 * 60 * 60 * 1000,
    mobTickMs: 140,
    dropExpireMs: 90 * 1000,
  },
};

export function getServerConfig(mode: ServerMode = 'pre-renewal'): FullServerConfig {
  return SERVER_CONFIGS[mode] || SERVER_CONFIGS['pre-renewal'];
}

export function toPublicServerConfig(cfg: FullServerConfig): ServerConfigSnapshot {
  return {
    mode: cfg.mode,
    label: cfg.label,
    packetVer: cfg.packetVer,
    packetVerLabel: cfg.packetVerLabel,
    clientLine: cfg.clientLine,
    rationale: cfg.rationale,
    rates: { ...cfg.rates },
    deathPenalty: { ...cfg.deathPenalty },
    combatRules: { ...cfg.combatRules },
  };
}
