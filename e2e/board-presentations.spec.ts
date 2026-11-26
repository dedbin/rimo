import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { PPTX_PRESENTATION_TYPE } from "../lib/board/presentations";
import { canvas, invitation, openBoard, saved, texts } from "./board-ui";
import { expect, test } from "./fixtures";
import { createLessonPdf } from "./presentation-fixture";

const uploadLabel = "Добавить презентацию (PDF, PPTX)";
const nextLabel = "Следующий слайд";
const goToLabel = "Перейти к слайду";
const dropHint = "Отпустите файл PDF или PPTX";
const presentations = (page: Page) => canvas(page).locator("[data-presentation-slide]");
const pdfPagePath = /^\/api\/assets\/[a-f0-9-]{36}\/pages\/([1-9]\d*)$/;

interface PresentationFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

async function slideImage(layer: Locator): Promise<string> {
  const image = layer.locator("img");
  await expect(image).toBeVisible();
  return image.evaluate((node: HTMLImageElement) => new URL(node.src).pathname);
}

async function waitForUpload(page: Page) {
  const response = await page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/presentations") && response.request().method() === "POST");
  expect(response.status(), response.ok() ? undefined : await response.text().catch(() => undefined)).toBe(201);
}

async function upload(page: Page, file: PresentationFile | string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: uploadLabel, exact: true }).click();
  const uploaded = waitForUpload(page);
  await (await chooser).setFiles(file);
  await uploaded;
}

async function pastePresentation(target: Locator, { name, mimeType, buffer }: PresentationFile): Promise<boolean> {
  return target.evaluate((element, file) => {
    const clipboardData = new DataTransfer();
    const bytes = Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
    clipboardData.items.add(new File([bytes], file.name, { type: file.mimeType }));
    clipboardData.setData("text/plain", file.name);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, { name, mimeType, base64: buffer.toString("base64") });
}

async function fit(page: Page) {
  await page.getByRole("button", { name: "Уместить все", exact: true }).click();
}

async function measureSlideImage(layer: Locator, startedAt: number) {
  const image = layer.locator("img");
  await expect(image).toBeVisible();
  return image.evaluate((node: HTMLImageElement, start) => {
    const path = new URL(node.currentSrc).pathname;
    const load = performance.getEntriesByName(`rimo-pdf-load:${path}`, "mark").at(-1);
    if (!node.complete || node.naturalWidth === 0 || !load || load.startTime < start) {
      throw new Error("No completed page image load during the measured action");
    }
    const resource = performance.getEntriesByName(node.currentSrc, "resource").at(-1);
    return {
      path,
      elapsedMs: Math.round(load.startTime - start),
      transferBytes: resource instanceof PerformanceResourceTiming ? resource.transferSize : null,
    };
  }, startedAt);
}

test.describe("presentations on the board", () => {
  test.skip(process.env.RIMO_E2E_PRESENTATIONS !== "1", "Requires Poppler in the local export worker.");

  test("a pasted presentation makes an independent copy and viewers see saved slide changes", async ({ page, browser, scenario }, info) => {
    test.setTimeout(120_000);
    const boardTitle = "Презентации на доске";
    const boardId = await scenario.createBoard(boardTitle);
    await openBoard(page, boardId);
    const file = { name: "Линейная функция.pdf", mimeType: "application/pdf", buffer: await createLessonPdf(browser) };
    await upload(page, file);
    await expect(presentations(page)).toHaveCount(1);
    await page.getByRole("button", { name: boardTitle, exact: true }).click();
    const titleInput = page.getByRole("dialog").getByRole("textbox");
    expect(await pastePresentation(titleInput, file)).toBe(false);
    await page.keyboard.press("Escape");
    await expect(presentations(page)).toHaveCount(1);
    expect(await pastePresentation(canvas(page), file)).toBe(true);
    await expect(presentations(page)).toHaveCount(2);
    await expect(texts(page)).toHaveCount(0);
    await saved(page);
    await fit(page);
    await expect(presentations(page)).toHaveCount(2);
    const firstSlideImage = await slideImage(presentations(page).first());
    expect(firstSlideImage).toMatch(pdfPagePath);
    expect(firstSlideImage).toMatch(/\/pages\/1$/);
    expect(await slideImage(presentations(page).last())).toBe(firstSlideImage);

    const viewer = await scenario.guest(await invitation(page, "viewer"), "Ученик");
    await fit(viewer);
    await expect(presentations(viewer)).toHaveCount(2);
    await expect(viewer.getByRole("button", { name: uploadLabel, exact: true })).toHaveCount(0);
    expect(await pastePresentation(canvas(viewer), file)).toBe(false);
    const denied = await viewer.request.post(`/api/boards/${boardId}/presentations`, {
      headers: { Origin: new URL(viewer.url()).origin, "Content-Type": file.mimeType }, data: file.buffer,
    });
    expect(denied.status()).toBe(403);

    await presentations(page).first().locator("foreignObject").first().click();
    await page.getByRole("button", { name: nextLabel, exact: true }).click();
    const secondSlideImage = await slideImage(presentations(page).first());
    expect(secondSlideImage).toBe(firstSlideImage.replace(/\/1$/, "/2"));
    for (const participant of [page, viewer]) {
      await expect(presentations(participant).first()).toHaveAttribute("data-presentation-slide", "2");
      await expect(presentations(participant).last()).toHaveAttribute("data-presentation-slide", "1");
      expect(await slideImage(presentations(participant).first())).toBe(secondSlideImage);
    }
    await expect(viewer.getByRole("button", { name: nextLabel, exact: true })).toHaveCount(0);
    await saved(page);
    for (const participant of [page, viewer]) {
      await participant.reload({ waitUntil: "domcontentloaded" });
      await saved(participant);
      await fit(participant);
      await expect(presentations(participant).first()).toHaveAttribute("data-presentation-slide", "2");
      await expect(presentations(participant).last()).toHaveAttribute("data-presentation-slide", "1");
    }

    await presentations(page).first().locator("foreignObject").first().click();
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    await page.getByRole("button", { name: "Создать предпросмотр", exact: true }).click();
    const exportedSlide = page.frameLocator('iframe[title="Предпросмотр: Выделение"]').locator("[data-asset]");
    const expectedImage = (await (await page.request.get(secondSlideImage)).body()).toString("base64");
    expect(await exportedSlide.evaluate((node, base64) =>
      node.getAttribute("href") === `data:image/webp;base64,${base64}`, expectedImage)).toBe(true);
    await page.keyboard.press("Escape");

    const downloadEvent = page.waitForEvent("download");
    await page.getByRole("button", { name: "Действия с доской", exact: true }).click();
    await page.getByRole("button", { name: "Архив", exact: true }).click();
    const archive = info.outputPath("presentations.rimo");
    await (await downloadEvent).saveAs(archive);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Действия с доской", exact: true }).click();
    await page.getByLabel("Архив Rimo", { exact: true }).setInputFiles(archive);
    await page.waitForURL((url) => url.pathname.startsWith("/board/") && url.pathname !== `/board/${boardId}`);
    await saved(page);
    await fit(page);
    await expect(presentations(page)).toHaveCount(2);
    await expect(presentations(page).first()).toHaveAttribute("data-presentation-slide", "2");
    const restoredSlideImage = await slideImage(presentations(page).first());
    expect(restoredSlideImage).toMatch(/\/pages\/2$/);
    expect(restoredSlideImage).not.toBe(secondSlideImage);
    await presentations(page).first().locator("foreignObject").first().click();
    await page.getByLabel(goToLabel, { exact: true }).selectOption("2");
    await expect(presentations(page).first()).toHaveAttribute("data-presentation-slide", "3");
    await expect(presentations(page).last()).toHaveAttribute("data-presentation-slide", "1");
    await expect(presentations(page).first().locator("img")).toBeVisible();
  });

  test("dropping files inserts each presentation in order at the pointer", async ({ page, browser, browserName, scenario }, info) => {
    test.skip(browserName !== "chromium", "Filesystem drag is driven through Chromium CDP.");
    const boardId = await scenario.createBoard("Перетаскивание презентаций");
    await openBoard(page, boardId);
    const pdf = await createLessonPdf(browser);
    const paths = [info.outputPath("Урок 1.pdf"), info.outputPath("Урок 2.pdf")];
    await Promise.all(paths.map((path) => writeFile(path, pdf)));

    const layers = canvas(page).locator('[data-board-layers="true"]');
    const initialCamera = await layers.getAttribute("style");
    const position = { x: 595, y: 435 };
    await page.mouse.move(380, 320);
    await page.keyboard.down("Control");
    try {
      await page.mouse.wheel(0, -70);
    } finally {
      await page.keyboard.up("Control");
    }
    await expect(layers).not.toHaveAttribute("style", initialCamera!);
    const cameraBeforeDrop = await layers.getAttribute("style");

    const cdp = await page.context().newCDPSession(page);
    const drag = { ...position, data: { items: [], files: paths, dragOperationsMask: 1 } };
    try {
      await cdp.send("Input.dispatchDragEvent", { ...drag, type: "dragEnter" });
      await cdp.send("Input.dispatchDragEvent", { ...drag, type: "dragOver" });
      await expect(page.getByText(dropHint, { exact: true })).toBeVisible();
      await cdp.send("Input.dispatchDragEvent", { ...drag, type: "drop" });
      await expect(page.getByText(dropHint, { exact: true })).toBeHidden();
    } finally {
      await cdp.detach();
    }
    await expect(presentations(page).locator("title")).toHaveText(["Урок 1", "Урок 2"]);
    await expect(page.getByRole("button", { name: nextLabel, exact: true })).toBeEnabled();
    await expect(layers).toHaveAttribute("style", cameraBeforeDrop!);
    const firstSlide = await presentations(page).first().locator("rect").first().boundingBox();
    expect(firstSlide).not.toBeNull();
    expect(firstSlide!.x + firstSlide!.width / 2).toBeCloseTo(position.x, 0);
    expect(firstSlide!.y + firstSlide!.height / 2).toBeCloseTo(position.y, 0);
    await saved(page);
  });

  test("pastes a PowerPoint file with the supplied local fixture", async ({ page, scenario }) => {
    const fixture = process.env.RIMO_E2E_PPTX_FIXTURE;
    test.skip(!fixture, "Provide RIMO_E2E_PPTX_FIXTURE to exercise LibreOffice with a multi-slide deck.");
    const boardId = await scenario.createBoard("Презентация PowerPoint");
    await openBoard(page, boardId);
    const file = { name: basename(fixture!), mimeType: PPTX_PRESENTATION_TYPE, buffer: await readFile(fixture!) };
    const uploaded = waitForUpload(page);
    expect(await pastePresentation(canvas(page), file)).toBe(true);
    await uploaded;
    await page.getByRole("button", { name: nextLabel, exact: true }).click();
    await expect(presentations(page)).toHaveAttribute("data-presentation-slide", "2");
    await expect(presentations(page).locator("img")).toBeVisible();
    await saved(page);
  });
});

test("a 157-page PDF loads only the visible pages and syncs direct page jumps", async ({ page, scenario }, info) => {
  const fixture = process.env.RIMO_E2E_LONG_PDF;
  test.skip(!fixture, "Set RIMO_E2E_LONG_PDF to the local 157-page acceptance PDF.");
  test.setTimeout(120_000);
  const boardId = await scenario.createBoard("Длинный PDF");
  await openBoard(page, boardId);
  const pageRequests: number[] = [];
  page.on("request", (request) => {
    const match = pdfPagePath.exec(new URL(request.url()).pathname);
    if (request.method() === "GET" && match) pageRequests.push(Number(match[1]));
  });
  await page.evaluate(() => {
    document.addEventListener("load", ({ target }) => {
      if (target instanceof HTMLImageElement && target.closest("[data-presentation-slide]")) {
        performance.mark(`rimo-pdf-load:${new URL(target.currentSrc).pathname}`);
      }
    }, true);
  });

  const importStart = await page.evaluate(() => performance.now());
  await upload(page, fixture!);
  const layer = presentations(page);
  await expect(layer).toHaveCount(1);
  await expect(layer).toHaveAttribute("data-presentation-slide", "1");
  await expect(layer.getByText("1 / 157", { exact: true })).toBeVisible();
  const first = await measureSlideImage(layer, importStart);
  expect(first.path).toMatch(/\/pages\/1$/);
  expect([...new Set(pageRequests)]).toEqual([1]);

  await saved(page);
  const viewer = await scenario.guest(await invitation(page, "viewer"), "Ученик");
  await fit(viewer);
  expect(await slideImage(presentations(viewer))).toBe(first.path);
  await layer.locator("foreignObject").first().click();
  expect([...new Set(pageRequests)]).toEqual([1]);

  const jump = async (pageNumber: number) => {
    const input = page.getByRole("spinbutton", { name: goToLabel, exact: true });
    await input.fill(String(pageNumber));
    const start = await page.evaluate(() => performance.now());
    await input.press("Enter");
    await expect(layer).toHaveAttribute("data-presentation-slide", String(pageNumber));
    return measureSlideImage(layer, start);
  };
  const last = await jump(157);
  expect(last.path).toBe(first.path.replace(/\/1$/, "/157"));
  expect([...new Set(pageRequests)]).toEqual([1, 157]);
  await expect(presentations(viewer)).toHaveAttribute("data-presentation-slide", "157");
  expect(await slideImage(presentations(viewer))).toBe(last.path);
  expect((await jump(1)).path).toBe(first.path);
  const repeatedLast = await jump(157);
  expect(repeatedLast.path).toBe(last.path);
  expect([...new Set(pageRequests)]).toEqual([1, 157]);

  const timings = {
    uploadAndFirstImageMs: first.elapsedMs,
    lastPageFirstVisitMs: last.elapsedMs,
    lastPageRepeatMs: repeatedLast.elapsedMs,
    transferBytes: { first: first.transferBytes, last: last.transferBytes, repeatedLast: repeatedLast.transferBytes },
    pageGetRequests: pageRequests,
  };
  const output = info.outputPath("lazy-pdf-timings.json");
  await writeFile(output, `${JSON.stringify(timings, null, 2)}\n`);
  await info.attach("lazy-pdf-timings", { path: output, contentType: "application/json" });
});
