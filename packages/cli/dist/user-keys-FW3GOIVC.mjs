import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import {
  makeCtx,
  printJson,
  printTable
} from "./chunk-DQKJ4NP4.mjs";
import "./chunk-5UKJQ2WP.mjs";
import "./chunk-IEA3C2NH.mjs";
import "./chunk-IY5PSUNH.mjs";
import "./chunk-PJVKMIIJ.mjs";
import "./chunk-3U5ZJF6I.mjs";
import "./chunk-2RZBHQ6I.mjs";
import "./chunk-AFPSFB4U.mjs";
import "./chunk-E7H5QITT.mjs";
import "./chunk-PQ47GUQ3.mjs";
import "./chunk-CHS6HSKR.mjs";
import "./chunk-IBMWJ3G4.mjs";
import "./chunk-6K7PF2M2.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-HJEWGJYT.mjs";
import {
  ApiError
} from "./chunk-EPCL7EMK.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-BEULJO3A.mjs";
import "./chunk-CHE5XIMQ.mjs";
import "./chunk-236HKTFA.mjs";
import "./chunk-JYOOXWJZ.mjs";

// packages/cli/src/user-keys.ts
async function listMineKeys(cmd) {
  const ctx = await makeCtx(cmd);
  const listing = await ctx.client.listUserKeys();
  if (ctx.json) {
    printJson({ home: ctx.client.base, ...listing });
    return;
  }
  printTable(
    listing.keys.map((row) => ({
      provider: row.provider,
      mine: row.present ? `v${row.version}` : "not set",
      updated: row.updatedAt ? row.updatedAt.slice(0, 10) : "",
      active: row.source
    }))
  );
  console.log(`
home: ${ctx.client.base}`);
}
async function setMineKey(cmd, provider, key) {
  const ctx = await makeCtx(cmd);
  const saved = await ctx.client.setUserKey(provider, key);
  if (ctx.json) {
    printJson(saved);
    return;
  }
  console.log(`${saved.provider}: stored sealed for your account (v${saved.version}, ${saved.credentialRef}) on ${ctx.client.base}`);
}
async function removeMineKey(cmd, provider) {
  const ctx = await makeCtx(cmd);
  let removed;
  try {
    ({ removed } = await ctx.client.deleteUserKey(provider));
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.code === "no-user-key") {
      removed = false;
    } else {
      throw err;
    }
  }
  if (ctx.json) {
    printJson({ provider, removed });
    return;
  }
  console.log(
    removed ? `${provider}: removed per-user key from ${ctx.client.base}` : `${provider}: no stored per-user key on ${ctx.client.base} \u2014 nothing to remove`
  );
}
export {
  listMineKeys,
  removeMineKey,
  setMineKey
};
