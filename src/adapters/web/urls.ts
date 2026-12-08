// The URLs of Rooms, Walls and Models, built in one place for the pages and the routes. Names are
// never part of a URL, so renaming a Room or a Wall leaves every link working.

import type { ModelRef, WallRef } from "../../domain/repositories";

/** A Room's link: whoever has it may enter. The invite link copies it. */
export const roomUrl = (room: string) => `/rooms/${room}`;

/**
 * Where a browser reaches the server: `PUBLIC_URL`, when the server sits behind another address,
 * or else localhost on the server's port.
 */
export const publicUrl = (given: string | undefined, port: number) => given || `http://localhost:${port}`;

/** A Room's full link, for the server log. */
export const roomLink = (base: string, room: string) => new URL(roomUrl(room), base).href;

/** The Room dialog's body, fetched fresh when the dialog opens. */
export const roomDialogUrl = (room: string) => `${roomUrl(room)}/dialog`;

/** Renames a Room. */
export const roomNameUrl = (room: string) => `${roomUrl(room)}/name`;

/** Sets a Room's API Key. */
export const apiKeyUrl = (room: string) => `${roomUrl(room)}/api-key`;

/** Removes a Room's API Key. */
export const apiKeyRemoveUrl = (room: string) => `${apiKeyUrl(room)}/remove`;

/** A Room's Walls: adding a Wall posts here. */
export const wallsUrl = (room: string) => `${roomUrl(room)}/walls`;

/** A Wall's page. */
export const wallUrl = (ref: WallRef) => `${wallsUrl(ref.room)}/${ref.wall}`;

/** Renames a Wall. */
export const wallNameUrl = (ref: WallRef) => `${wallUrl(ref)}/name`;

/** The Models on a Wall: the Wall polls them here, and New posts here to hang a new one. */
export const modelsOnWallUrl = (ref: WallRef) => `${wallUrl(ref)}/models`;

/** A Wall's order: the order select posts here. */
export const wallOrderUrl = (ref: WallRef) => `${wallUrl(ref)}/order`;

/** A Model's page; its requests, Views and Download hang below it. */
export const modelUrl = (ref: ModelRef) => `${roomUrl(ref.room)}/models/${ref.model}`;

/** Takes a Model off its Wall. */
export const takeOffUrl = (ref: ModelRef) => `${modelUrl(ref)}/take-off`;

/** Hangs a Model taken off back on its Wall. */
export const hangBackUrl = (ref: ModelRef) => `${modelUrl(ref)}/hang-back`;
