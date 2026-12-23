import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeyDialog } from "@/components/KeyDialog";
import { emptyKeyHelp, serverConfig } from "./server-config";

describe("serverConfig", () => {
  it("lends the server key only with the flag and a key", () => {
    expect(serverConfig({ FAL_KEY: "k" })).toEqual({ serverKey: false, mock: false });
    expect(serverConfig({ SOSIE_ALLOW_SERVER_KEY: "1" })).toEqual({ serverKey: false, mock: false });
    expect(serverConfig({ FAL_KEY: "k", SOSIE_ALLOW_SERVER_KEY: "1" })).toEqual({ serverKey: true, mock: false });
    expect(serverConfig({ SOSIE_MOCK: "1" })).toEqual({ serverKey: false, mock: true });
  });
});

describe("the key dialog says what the server really does", () => {
  const render = (config: Parameters<typeof KeyDialog>[0]["config"]) => renderToStaticMarkup(createElement(KeyDialog, { open: false, onClose: () => {}, config }));

  it("never offers the server's key when the server doesn't lend it", () => {
    const html = render({ serverKey: false, mock: false });
    expect(html).not.toMatch(/server(&#x27;|')s (own )?key/);
    expect(html).toContain("doesn");
  });

  it("offers it when it does, and says demo mode never calls fal.ai", () => {
    expect(render({ serverKey: true, mock: false })).toMatch(/this server(&#x27;|')s own key/);
    expect(render({ serverKey: false, mock: true })).toContain("never calls fal.ai");
  });

  it("says nothing about it until the server has answered", () => {
    expect(emptyKeyHelp(null)).toBeNull();
    expect(render(null)).not.toMatch(/server(&#x27;|')s/);
  });
});
