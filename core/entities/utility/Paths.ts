import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Engine repository root (`core/entities/utility` -> repository root). */
export const ENGINE_ROOT: string = resolve(__dirname, "../../..");
export const PROMPTS_DIR: string = resolve(ENGINE_ROOT, "prompts");
export const TEMPLATES_DIR: string = resolve(ENGINE_ROOT, "templates");
