// The URLs of Walls and Models, built in one place for the pages and the routes.

import type { ModelRef, WallRef } from "../../domain/repositories";

/** A Room's Walls: adding a Wall posts here. */
export const wallsUrl = (room: string) => `/rooms/${room}/walls`;

/** A Wall's page. */
export const wallUrl = (ref: WallRef) => `${wallsUrl(ref.room)}/${ref.wall}`;

/** The Models on a Wall: the Wall polls them here, and New posts here to hang a new one. */
export const modelsOnWallUrl = (ref: WallRef) => `${wallUrl(ref)}/models`;

/** A Wall's order: the order select posts here. */
export const wallOrderUrl = (ref: WallRef) => `${wallUrl(ref)}/order`;

/** A Model's page; its requests, Views and Download hang below it. */
export const modelUrl = (ref: ModelRef) => `/rooms/${ref.room}/models/${ref.model}`;
