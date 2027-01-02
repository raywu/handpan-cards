import { handle } from "./handler.js";
import { createStore } from "./store-supabase.js";

export default {
  fetch(request, env) {
    return handle(request, env, { store: createStore(env), now: () => new Date() });
  },
};
