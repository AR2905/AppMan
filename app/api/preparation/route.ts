import { connection } from "next/server";
import { PreparationState } from "@/app/lib/models/preparation-state";
import { connectToDatabase } from "@/app/lib/mongodb";

const PREPARATION_KEY = "default";

type PreparationPayload = {
  tabs: unknown[];
  checked: Record<string, boolean>;
  history: unknown[];
};

function databaseError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.includes("MONGODB_URI")) {
    return Response.json({ error: error.message }, { status: 500 });
  }

  console.error(fallback, error);
  return Response.json({ error: fallback }, { status: 500 });
}

function parsePayload(body: unknown): PreparationPayload | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }

  const { tabs, checked, history } = body as Record<string, unknown>;

  if (!Array.isArray(tabs) || tabs.length === 0) return null;

  if (
    typeof checked !== "object" ||
    checked === null ||
    Array.isArray(checked)
  ) {
    return null;
  }

  if (!Array.isArray(history)) return null;

  return {
    tabs,
    checked: checked as Record<string, boolean>,
    history,
  };
}

export async function GET() {
  await connection();

  try {
    await connectToDatabase();
    const preparation = await PreparationState.findOne({
      key: PREPARATION_KEY,
    }).lean();

    return Response.json({
      tabs: preparation?.tabs ?? null,
      checked: preparation?.checked ?? {},
      history: preparation?.history ?? [],
    });
  } catch (error) {
    return databaseError(error, "Could not load preparation progress.");
  }
}

export async function PUT(request: Request) {
  await connection();

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const payload = parsePayload(body);

  if (!payload) {
    return Response.json(
      { error: "Invalid preparation state." },
      { status: 400 },
    );
  }

  try {
    await connectToDatabase();
    const preparation = await PreparationState.findOneAndUpdate(
      { key: PREPARATION_KEY },
      { $set: payload },
      {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
        runValidators: true,
      },
    ).lean();

    return Response.json({
      tabs: preparation?.tabs ?? payload.tabs,
      checked: preparation?.checked ?? payload.checked,
      history: preparation?.history ?? payload.history,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "ValidationError") {
      return Response.json(
        { error: "Invalid preparation state." },
        { status: 400 },
      );
    }

    return databaseError(error, "Could not save preparation progress.");
  }
}
