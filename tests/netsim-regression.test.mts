import assert from "node:assert/strict";
import test from "node:test";

import { hashPrompt } from "@/lib/rate-limit";
import { sanitizeCallbackUrl } from "@/lib/url-safety";
import { toFlow, toStored, type FlowEdge, type FlowNode } from "@/lib/topology-types";
import { findDuplicateIPs, parseIPv4Cidr, validateTopology } from "@/lib/topology-validation";
import { hasUnresolvedPlaceholders, lintConfig, scriptArtifactMeta } from "@/lib/linters";
import { CONFIG_TEMPLATES, templatesForNode } from "@/lib/templates";
import {
  GEMINI_FALLBACK_MODEL,
  GEMINI_FALLBACK_MODELS,
  GEMINI_MODEL,
  GeminiError,
  geminiGenerate,
} from "@/lib/gemini";
import Project from "@/models/Project";

test("H01 & H05: hashPrompt mengisolasi scope proyek/user dan membaca payload penuh > 4000 karakter", () => {
  const h1 = hashPrompt("config", "userA:proj1:2026-12-02", "payload-sama");
  const h2 = hashPrompt("config", "userB:proj2:2026-12-02", "payload-sama");
  assert.notEqual(h1, h2);

  const prefix = "a".repeat(4500);
  const hLong1 = hashPrompt("config", "userA:proj1:2026-12-02", `${prefix}-edge1`);
  const hLong2 = hashPrompt("config", "userA:proj1:2026-12-02", `${prefix}-edge2`);
  assert.notEqual(hLong1, hLong2);
});

test("M01: sanitizeCallbackUrl menolak open-redirect eksternal dan loop auth", () => {
  assert.equal(sanitizeCallbackUrl("https://evil.example/steal"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("//evil.example/steal"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/\\evil.example"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/login"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/register"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/dashboard/projects?page=2"), "/dashboard/projects?page=2");
  assert.equal(sanitizeCallbackUrl("/editor/675000000000000000000001"), "/editor/675000000000000000000001");
});

test("M08: round-trip toStored <-> toFlow mempertahankan linkType fiber/wireless, description, dan nullable VLAN", () => {
  const nodes: FlowNode[] = [
    {
      id: "n1",
      type: "device",
      position: { x: 100, y: 120 },
      data: {
        type: "router",
        vendor: "mikrotik",
        hostname: "RB-Core",
        model: "RB4011",
        interfaces: [
          { name: "sfp-sfpplus1", ip: "10.0.0.1/30", vlan: 100, description: "Uplink Fiber" },
          { name: "ether2", ip: "", vlan: null, description: "" },
        ],
      },
    },
    {
      id: "n2",
      type: "device",
      position: { x: 400, y: 120 },
      data: {
        type: "switch",
        vendor: "cisco",
        hostname: "SW-Dist",
        model: "2960",
        interfaces: [{ name: "Gi0/1", ip: "10.0.0.2/30", vlan: 100, description: "Trunk" }],
      },
    },
  ];

  const edges: FlowEdge[] = [
    {
      id: "e1",
      source: "n1",
      target: "n2",
      sourceHandle: "source-sfp-sfpplus1",
      targetHandle: "target-Gi0/1",
      data: { linkType: "fiber", sourceInterface: "sfp-sfpplus1", targetInterface: "Gi0/1" },
    },
  ];

  const stored = toStored(nodes, edges);
  assert.equal(stored.edges[0]?.linkType, "fiber");
  assert.equal(stored.nodes[0]?.properties.interfaces[0]?.description, "Uplink Fiber");
  assert.equal(stored.nodes[0]?.properties.interfaces[1]?.vlan, null);

  const restored = toFlow(stored);
  assert.equal(restored.edges[0]?.data?.linkType, "fiber");
  assert.equal(restored.edges[0]?.sourceHandle, "source-sfp-sfpplus1");
  assert.equal(restored.edges[0]?.targetHandle, "target-Gi0/1");
  assert.equal(restored.nodes[0]?.data.interfaces[0]?.description, "Uplink Fiber");
});

test("M09: parseIPv4Cidr dan validateTopology mendeteksi IP rusak, konflik lintas prefix, serta tidak memperingatkan port switch L2 kosong", () => {
  assert.equal(parseIPv4Cidr("300.0.0.1/99"), null);
  assert.equal(parseIPv4Cidr("192.168.1.0/24"), null);
  assert.equal(parseIPv4Cidr("192.168.1.255/24"), null);
  assert.equal(parseIPv4Cidr("dhcp")?.kind, "dhcp");
  assert.equal(parseIPv4Cidr("192.168.1.10/24")?.ip, "192.168.1.10");

  const nodes: FlowNode[] = [
    {
      id: "r1",
      type: "device",
      position: { x: 0, y: 0 },
      data: {
        type: "router",
        vendor: "mikrotik",
        hostname: "RB-1",
        model: "RB4011",
        interfaces: [{ name: "ether1", ip: "192.168.1.1/24" }],
      },
    },
    {
      id: "r2",
      type: "device",
      position: { x: 200, y: 0 },
      data: {
        type: "router",
        vendor: "mikrotik",
        hostname: "RB-2",
        model: "RB4011",
        interfaces: [{ name: "ether1", ip: "192.168.1.1/25" }],
      },
    },
    {
      id: "sw1",
      type: "device",
      position: { x: 100, y: 200 },
      data: {
        type: "switch",
        vendor: "cisco",
        hostname: "SW-1",
        model: "2960",
        interfaces: [
          { name: "Gi0/1", ip: "" },
          { name: "Gi0/2", ip: "" },
        ],
      },
    },
  ];

  const duplicates = findDuplicateIPs(nodes);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0]?.[0], "192.168.1.1");

  const warnings = validateTopology(nodes, [
    { id: "e1", source: "r1", target: "sw1" },
    { id: "e2", source: "r2", target: "sw1" },
  ]);
  assert.ok(warnings.some((w) => w.level === "error" && w.message.includes("IP konflik")));
  assert.ok(!warnings.some((w) => w.message.includes("SW-1")));
});

test("H07, H08, M10, M11: semua template bawaan lulus lint, tidak pakai admin123, VLAN MikroTik benar, OSPF Cisco dibatasi ke router", () => {
  for (const tpl of CONFIG_TEMPLATES) {
    const targetType =
      tpl.allowedTypes?.[0] ??
      (tpl.vendor === "mikrotik" ? "router" : tpl.vendor === "cisco" ? "switch" : "server");
    const sampleScript = tpl.buildScript(
      {
        hostname: "TEST-DEV",
        type: targetType,
        interfaces: [
          { name: tpl.vendor === "cisco" ? "Gi0/1" : tpl.vendor === "linux" ? "eth0" : "ether1", ip: "10.10.0.1/24" },
          { name: tpl.vendor === "cisco" ? "Gi0/2" : "ether2", ip: "192.168.10.1/24" },
        ],
      },
      1
    );
    const lint = lintConfig({ type: targetType, vendor: tpl.vendor }, sampleScript);
    assert.equal(
      lint.isValid,
      true,
      `Template ${tpl.id} gagal lint: ${lint.issues.join("; ")}`
    );
  }

  const ciscoSsh = CONFIG_TEMPLATES.find((t) => t.id === "cisco-ssh")!;
  assert.ok(!ciscoSsh.script.includes("admin123"));
  assert.ok(hasUnresolvedPlaceholders(ciscoSsh.script).includes("<GANTI_PASSWORD_SSH_KUAT>"));

  const mikrotikVlan = CONFIG_TEMPLATES.find((t) => t.id === "mikrotik-vlan")!;
  assert.ok(!/bridge=bridge-local\s+interface=vlan10/.test(mikrotikVlan.script));
  assert.ok(mikrotikVlan.script.includes("vlan-filtering=yes"));

  const switchTemplates = templatesForNode("cisco", "switch");
  assert.ok(!switchTemplates.some((t) => t.id === "cisco-ospf"));

  const dhcpTpl = CONFIG_TEMPLATES.find((t) => t.id === "linux-dhcp-server")!;
  assert.equal(scriptArtifactMeta("linux", dhcpTpl.script).ext, "conf");

  const netplanTpl = CONFIG_TEMPLATES.find((t) => t.id === "linux-static-netplan")!;
  assert.equal(scriptArtifactMeta("linux", netplanTpl.script).ext, "yaml");
});

test("L04: duplikasi proyek dengan nama 150 karakter memotong aman <= 150 karakter", () => {
  const longName = "X".repeat(150);
  const doc = new Project({
    ownerId: "675000000000000000000001",
    name: longName,
    description: "uji batas panjang nama",
    topology: { nodes: [], edges: [] },
    configs: [],
  });
  const cloned = doc.duplicate() as { name: string; topologyRevision?: number };
  assert.ok(cloned.name.endsWith(" (Salinan)"));
  assert.ok(cloned.name.length <= 150);
  assert.equal(cloned.topologyRevision, 0);
});

test("Gemini 4 Hydrogen primary, filter thought parts, fallback otomatis saat 503, dan tidak fallback pada 429", async () => {
  const origFetch = globalThis.fetch;
  const origKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key-local";

  try {
    // 1. Primary gemini-4-hydrogen berhasil & filter part thought:true
    const urls1: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      urls1.push(String(input));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  { thought: true, text: "thinking internal..." },
                  { text: '{"ok":true}' },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const okRes = await geminiGenerate({
      mode: "topology",
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    assert.equal(okRes.modelUsed, GEMINI_MODEL);
    assert.equal(okRes.fallbackUsed, false);
    assert.deepEqual(okRes.json, { ok: true });
    assert.equal(urls1.length, 1);
    assert.ok(urls1[0]!.includes(`/models/${GEMINI_MODEL}:generateContent`));

    // 2. Primary HTTP 503 → fallback otomatis ke gemini-3.6-flash
    const urls2: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      urls2.push(String(input));
      if (urls2.length === 1) {
        return new Response(JSON.stringify({ error: { code: 503, message: "high demand" } }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ text: '{"ok":"fallback"}' }] },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const fbRes = await geminiGenerate({
      mode: "config",
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    assert.equal(fbRes.modelUsed, GEMINI_FALLBACK_MODEL);
    assert.equal(fbRes.fallbackUsed, true);
    assert.deepEqual(fbRes.json, { ok: "fallback" });
    assert.equal(urls2.length, 2);
    assert.ok(urls2[0]!.includes(`/models/${GEMINI_MODEL}:generateContent`));
    assert.ok(urls2[1]!.includes(`/models/${GEMINI_FALLBACK_MODEL}:generateContent`));

    // 3. Primary + Tier-2 sama-sama HTTP 503 → fallback otomatis ke Tier-3 (gemini-2.5-flash)
    const urls3Tier: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      urls3Tier.push(String(input));
      if (urls3Tier.length <= 2) {
        return new Response(JSON.stringify({ error: { code: 503, message: "high demand" } }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ text: "Balasan dari fallback tingkat 3." }] },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const fbTier3 = await geminiGenerate({
      mode: "chat",
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    const expectedTier3 = GEMINI_FALLBACK_MODELS[1];
    assert.equal(fbTier3.modelUsed, expectedTier3);
    assert.equal(fbTier3.fallbackUsed, true);
    assert.equal(fbTier3.text, "Balasan dari fallback tingkat 3.");
    assert.equal(urls3Tier.length, 3);
    assert.ok(urls3Tier[0]!.includes(`/models/${GEMINI_MODEL}:generateContent`));
    assert.ok(urls3Tier[1]!.includes(`/models/${GEMINI_FALLBACK_MODELS[0]}:generateContent`));
    assert.ok(urls3Tier[2]!.includes(`/models/${expectedTier3}:generateContent`));

    // 4. Primary HTTP 429 → lempar GeminiError(429) tanpa mencoba fallback
    const urls3: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      urls3.push(String(input));
      return new Response(JSON.stringify({ error: { code: 429, message: "quota exceeded" } }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    await assert.rejects(
      geminiGenerate({ mode: "chat", systemPrompt: "sys", userPrompt: "usr" }),
      (err: unknown) => err instanceof GeminiError && err.status === 429
    );
    assert.equal(urls3.length, 1);
  } finally {
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origKey;
  }
});
