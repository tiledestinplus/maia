const ALLOWED_ORIGINS = new Set([
  "https://studiomaia.com.br",
  "https://www.studiomaia.com.br",
  "https://tiledestinplus.github.io"
]);

const json = (data, status = 200, origin = "") => new Response(JSON.stringify(data), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(origin ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Vary": "Origin"
    } : {})
  }
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      if (!ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        }
      });
    }

    if (url.pathname !== "/generate" || request.method !== "POST") {
      return json({ error: "Rota não encontrada." }, 404, ALLOWED_ORIGINS.has(origin) ? origin : "");
    }

    if (!ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "Origem não autorizada." }, 403);
    }

    if (!env.OPENROUTER_API_KEY || !env.MAIA_STUDIO_TOKEN) {
      return json({ error: "A configuração segura do Worker está incompleta." }, 500, origin);
    }

    const authorization = request.headers.get("Authorization") || "";
    const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!suppliedToken || suppliedToken !== env.MAIA_STUDIO_TOKEN) {
      return json({ error: "Acesso privado não autorizado." }, 401, origin);
    }

    const length = Number(request.headers.get("Content-Length") || "0");
    if (length > 12000) return json({ error: "Solicitação muito grande." }, 413, origin);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Envie um JSON válido." }, 400, origin);
    }

    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (prompt.length < 30 || prompt.length > 5000) {
      return json({ error: "O prompt deve ter entre 30 e 5.000 caracteres." }, 400, origin);
    }

    try {
      const upstream = await fetch("https://openrouter.ai/api/v1/images", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.OPENROUTER_API_KEY}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://studiomaia.com.br",
          "X-Title": "Studio Maia — Visual Lab"
        },
        body: JSON.stringify({
          model: "google/gemini-3.1-flash-image",
          prompt
        })
      });

      const raw = await upstream.text();
      let result;
      try { result = JSON.parse(raw); } catch { result = null; }

      if (!upstream.ok) {
        const message = result?.error?.message || "A OpenRouter não conseguiu concluir a geração.";
        return json({ error: message, upstream_status: upstream.status }, upstream.status, origin);
      }

      const first = result?.data?.[0];
      if (!first || (!first.b64_json && !first.url)) {
        return json({ error: "A resposta da OpenRouter não trouxe uma imagem utilizável." }, 502, origin);
      }

      return json({
        image_data: first.b64_json && first.media_type
          ? `data:${first.media_type};base64,${first.b64_json}`
          : (first.b64_json ? `data:image/png;base64,${first.b64_json}` : null),
        image_url: first.url || null,
        media_type: first.media_type || null,
        cost: result?.usage?.cost ?? null,
        model: "google/gemini-3.1-flash-image"
      }, 200, origin);
    } catch {
      return json({ error: "Falha de conexão com a OpenRouter. Tente novamente." }, 502, origin);
    }
  }
};