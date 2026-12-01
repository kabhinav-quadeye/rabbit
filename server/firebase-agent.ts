import {
  cert,
  deleteApp as deleteAdmin,
  initializeApp as initializeAdmin,
} from "firebase-admin/app";
import { getFirestore as adminFirestore } from "firebase-admin/firestore";
import type { AgentKeyStore } from "./agent-api.ts";
import { getAuth as adminAuth } from "firebase-admin/auth";
import { deleteApp, initializeApp, type FirebaseOptions } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  signInWithCustomToken,
} from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { createFirebaseService } from "../src/firebase-service.ts";
import {
  changeGoalSuggestions,
  type GoalSuggestionAction,
} from "./goal-suggestions.ts";
import type { GoalSuggestionInbox } from "../src/goal-webfetch.ts";
import type { Goal, GoalTask } from "../src/types.ts";
import { AppError, createService } from "./domain.ts";
import type { AgentTools } from "./mcp.ts";

export function createFirebaseAgent(
  config: FirebaseOptions,
  credentials?: string,
) {
  const account = credentials ? JSON.parse(credentials) : undefined;
  if (account && account.project_id !== config.projectId)
    throw new Error("The Firebase credential belongs to a different project.");
  const admin = initializeAdmin(
    {
      projectId: config.projectId,
      ...(account ? { credential: cert(account) } : {}),
    },
    crypto.randomUUID(),
  );
  const auth = adminAuth(admin);
  const db = adminFirestore(admin);
  const collection = db.collection("agentKeys");
  const keys: AgentKeyStore = {
    async expires(uid) {
      return (await collection.doc(uid).get()).data()?.expires;
    },
    replace(uid, hash, expires) {
      return collection.doc(uid).set({ hash, expires });
    },
    revoke(uid) {
      return collection.doc(uid).delete();
    },
    async owner(hash) {
      const snapshot = await collection
        .where("hash", "==", hash)
        .limit(1)
        .get();
      const key = snapshot.docs[0];
      return key && key.data().expires > Date.now() ? key.id : undefined;
    },
  };
  const inbox: GoalSuggestionAction = async (uid, goalId, command) => {
    if (command.kind === "queue" && (await auth.getUser(uid)).disabled)
      throw new AppError("This Rabbit account is disabled.", 403);
    const goalRef = db.collection("goals").doc(goalId);
    const inboxRef = db
      .collection("goalSuggestionInboxes")
      .doc(uid)
      .collection("goals")
      .doc(goalId);
    // The inbox is server-only. Recheck membership against the goal inside the
    // transaction so approval can consume the draft and create exactly one task.
    return db.runTransaction(async (tx) => {
      const [goalDoc, inboxDoc] = await Promise.all([
        tx.get(goalRef),
        tx.get(inboxRef),
      ]);
      const current = goalDoc.data() as Goal | undefined;
      const state = {
        users: [],
        groups: [],
        posts: [],
        goals: current ? [current] : [],
      };
      const { goal } = createService(state).goalSnapshot(uid, goalId, false);
      const update = changeGoalSuggestions(
        goal,
        command,
        inboxDoc.data() as GoalSuggestionInbox | undefined,
      );
      if (!update.next) return update.result;
      if (update.description) {
        const snapshot = await tx.get(
          db.collection("goalTasks").where("goalId", "==", goalId).limit(500),
        );
        const goalTasks = snapshot.docs.map((doc) => doc.data() as GoalTask);
        const [task] = createService({ ...state, goalTasks }).createTask(
          uid,
          goalId,
          {
            description: update.description,
          },
        );
        tx.create(db.collection("goalTasks").doc(task.id), task);
        tx.set(inboxRef, update.next);
        return task;
      }
      tx.set(inboxRef, update.next);
      return update.result;
    });
  };

  return {
    keys,
    inbox,
    close: () => deleteAdmin(admin),
    async authenticate(authorization?: string) {
      try {
        const bearer = authorization?.match(/^Bearer (\S+)$/)?.[1];
        if (!bearer) throw new Error();
        const identity = await auth.verifyIdToken(bearer, true);
        if (identity.rabbitAgent === true) throw new Error();
        return identity.uid;
      } catch {
        throw new AppError("Sign in to manage agent access.", 401);
      }
    },
    actions(uid: string): AgentTools {
      const use = async <T>(
        action: (
          service: ReturnType<typeof createFirebaseService>,
        ) => Promise<T>,
      ) => {
        // The Firebase client authenticates with a scoped identity so every
        // read and write still passes through Firestore rules.
        const account = await auth.getUser(uid);
        if (account.disabled)
          throw new AppError("This Rabbit account is disabled.", 403);
        const app = initializeApp(config, crypto.randomUUID());
        try {
          const client = getAuth(app);
          const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
          if (authHost)
            connectAuthEmulator(client, `http://${authHost}`, {
              disableWarnings: true,
            });
          const db = getFirestore(app);
          const dbHost = process.env.FIRESTORE_EMULATOR_HOST;
          if (dbHost) {
            const address = new URL(`http://${dbHost}`);
            connectFirestoreEmulator(
              db,
              address.hostname,
              Number(address.port),
            );
          }
          const key = await auth.createCustomToken(uid, { rabbitAgent: true });
          await signInWithCustomToken(client, key);
          return await action(createFirebaseService(client, db));
        } finally {
          await deleteApp(app);
        }
      };
      return {
        search: (query) =>
          use((service) =>
            service.request(`/search?q=${encodeURIComponent(query)}`),
          ),
        goals: () => use((service) => service.request("/goals")),
        goal: (goalId, includeTasks) =>
          use((service) => service.goalSnapshot(goalId, includeTasks)),
        propose: (kind, input) =>
          use((service) => service.queueAgentProposal(kind, input)),
      };
    },
  };
}
