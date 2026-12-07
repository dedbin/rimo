import type { Locator, Page } from "@playwright/test";

import { LayerType } from "../types/board-canvas";
import type { Point } from "../types/board-canvas";
import { canvas, copySelection, openBoard, saved } from "./board-ui";
import { autoPan } from "./cursor-edge-pan-ui";
import { expect, test } from "./fixtures";

const objectTools = (page: Page) => page.getByRole("toolbar", { name: "Оформление объекта", exact: true });

async function selectedTypes(page: Page): Promise<LayerType[]> {
  const copied = await copySelection(page);
  if (!copied) return [];
  const payload = JSON.parse(copied) as { layers: { type: LayerType }[] };
  return payload.layers.map((layer) => layer.type);
}

async function hitbox(shape: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return shape.evaluate((element) => {
    const graphic = element as SVGGraphicsElement;
    const bounds = graphic.getBBox();
    const matrix = graphic.getScreenCTM();
    if (!matrix) throw new Error("Expected a rendered SVG shape");
    const from = new DOMPoint(bounds.x, bounds.y).matrixTransform(matrix);
    const to = new DOMPoint(bounds.x + bounds.width, bounds.y + bounds.height).matrixTransform(matrix);
    return { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
  });
}

async function selectBox(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.click(1120, 850);
  await page.getByRole("button", { name: "Выделение", exact: true }).click();
  await expect.poll(() => selectedTypes(page)).toEqual([]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

test("selection boxes pick touched hitboxes in either direction and exclude separated objects", async ({ page, scenario }) => {
  const boardId = await scenario.createBoard("E2E пересечение хитбокса");
  await openBoard(page, boardId);
  const rectangle = canvas(page).locator("[data-layer-id] > rect");
  const ellipse = canvas(page).locator("[data-layer-id] > ellipse");

  await page.getByRole("button", { name: /^Прямоугольник/ }).click();
  await page.mouse.click(430, 340);
  await expect(rectangle).toHaveCount(1);
  await page.getByRole("button", { name: /^Эллипс/ }).click();
  await page.mouse.click(720, 460);
  await expect(ellipse).toHaveCount(1);
  await saved(page);
  // SVG geometry excludes the painted stroke included by Playwright's boundingBox.
  const rect = await hitbox(rectangle);
  const oval = await hitbox(ellipse);

  await selectBox(page, { x: rect.x - 40, y: rect.y - 40 }, { x: rect.x + 20, y: rect.y + 20 });
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle]);

  await selectBox(page, { x: rect.x + rect.width + 40, y: rect.y + rect.height + 40 },
    { x: rect.x + rect.width - 20, y: rect.y + rect.height - 20 });
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle]);

  await selectBox(page, { x: rect.x - 40, y: rect.y + 20 }, { x: rect.x, y: rect.y + 80 });
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle]);

  await selectBox(page, { x: rect.x - 40, y: rect.y - 40 }, { x: rect.x, y: rect.y });
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle]);

  await selectBox(page, { x: rect.x - 40, y: rect.y + 20 }, { x: rect.x - 1, y: rect.y + 80 });
  await expect.poll(() => selectedTypes(page)).toEqual([]);

  // This corner is outside the visible ellipse but inside its rectangular hitbox.
  await selectBox(page, { x: oval.x - 30, y: oval.y - 30 }, { x: oval.x + 5, y: oval.y + 5 });
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Ellipse]);
  await expect.poll(() => hitbox(rectangle)).toEqual(rect);
  await saved(page);
});

test("activating a toolbar tool clears the previous selection", async ({ page, scenario }) => {
  await openBoard(page, await scenario.createBoard("E2E смена инструмента"));
  const select = page.getByRole("button", { name: "Выделение", exact: true });
  const rectangle = canvas(page).locator("[data-layer-id] > rect");
  const handles = canvas(page).locator("[data-resize-handle]");
  await page.getByRole("button", { name: /^Прямоугольник/ }).click();
  await page.mouse.click(430, 340);
  await expect(rectangle).toHaveCount(1);

  for (const name of ["Маркер", "Ластик (Ctrl+E)", "Текст (Ctrl+T)", "Стикеры (Ctrl+S)", "Прямоугольник (Ctrl+R)",
    "Эллипс (Ctrl+O)", "График", "Лазерная указка", "Выделение"]) {
    await test.step(name, async () => {
      await select.click();
      await page.mouse.click(480, 390);
      await expect(objectTools(page)).toBeVisible();
      await expect(handles).not.toHaveCount(0);

      await page.getByRole("button", { name, exact: true }).click();
      await expect.poll(() => selectedTypes(page), { timeout: 3000 }).toEqual([]);
      await expect(objectTools(page)).toHaveCount(0);
      await expect(handles).toHaveCount(0);
      await page.keyboard.press("Delete");
      await expect(rectangle).toHaveCount(1);
    });
  }
});

test("shortcuts and tool options clear a multi-object selection", async ({ page, scenario }) => {
  await openBoard(page, await scenario.createBoard("E2E смена инструмента для группы"));
  await page.getByRole("button", { name: /^Прямоугольник/ }).click();
  await page.mouse.click(430, 340);
  await page.getByRole("button", { name: /^Эллипс/ }).click();
  await page.mouse.click(720, 460);

  const selectBoth = async () => {
    await page.getByRole("button", { name: "Выделение", exact: true }).click();
    await page.mouse.click(480, 390);
    await canvas(page).locator("[data-layer-id] > ellipse").click({ modifiers: ["Shift"] });
    await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle, LayerType.Ellipse]);
  };
  await selectBoth();
  await page.keyboard.press("Control+e");
  await expect.poll(() => selectedTypes(page), { timeout: 3000 }).toEqual([]);
  await expect(page.getByRole("button", { name: /^Ластик/ })).toHaveAttribute("aria-pressed", "true");

  await selectBoth();
  await page.getByRole("button", { name: "Настройки маркера", exact: true }).click();
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle, LayerType.Ellipse]);
  await page.getByRole("menuitemradio", { name: "Толщина маркера: 24 пкс", exact: true }).click();
  await expect.poll(() => selectedTypes(page), { timeout: 3000 }).toEqual([]);
  await expect(page.getByRole("button", { name: "Маркер", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  await selectBoth();
  await page.getByRole("button", { name: "Линии", exact: true }).click();
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Rectangle, LayerType.Ellipse]);
  await page.getByRole("menuitemradio", { name: "Отрезок", exact: true }).click();
  await expect.poll(() => selectedTypes(page), { timeout: 3000 }).toEqual([]);
  await page.mouse.move(640, 380);
  await page.mouse.down();
  await page.mouse.move(780, 400, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => selectedTypes(page)).toEqual([LayerType.Line]);
});

test("a selection near the left edge leaves the marker button clickable", async ({ page, scenario }) => {
  await openBoard(page, await scenario.createBoard("E2E выделение у панели инструментов"));
  await expect(autoPan(page)).toHaveAttribute("aria-pressed", "true");
  await autoPan(page).click();
  await expect(autoPan(page)).toHaveAttribute("aria-pressed", "false");
  const insertRectangle = page.getByRole("button", { name: /^Прямоугольник/ });
  const marker = page.getByRole("button", { name: "Маркер", exact: true });
  await insertRectangle.click();
  await page.mouse.click(430, 340);
  const popup = await objectTools(page).boundingBox();
  const button = await marker.boundingBox();
  if (!popup || !button) throw new Error("Expected both toolbars to be visible");

  await insertRectangle.click();
  await page.mouse.click(button.x + button.width + 24, button.y + button.height / 2 + popup.height / 2 + 12);
  await expect(canvas(page).locator("[data-layer-id] > rect")).toHaveCount(2);
  await expect(objectTools(page)).toBeVisible();
  await objectTools(page).getByRole("button").first().click({ trial: true, timeout: 3000 });
  await marker.click({ timeout: 3000 });
  await expect(marker).toHaveAttribute("aria-pressed", "true");
  await expect(objectTools(page)).toHaveCount(0);
});
