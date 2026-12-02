// A page that uses one message: its bundle must contain that message and no other.
import { m } from "../generated/messages.js";

export const render = (name: string) => m.greeting({ name });
