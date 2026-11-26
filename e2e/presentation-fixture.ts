import type { Browser } from "@playwright/test";

export async function createLessonPdf(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html>
      <html lang="ru"><meta charset="utf-8"><style>
        @page { size: 960px 540px; margin: 0; }
        * { box-sizing: border-box; }
        body { margin: 0; font: 24px Arial, sans-serif; }
        section { height: 540px; padding: 68px 84px; break-after: page; background: #edf6f0; color: #133a30; }
        section:last-child { break-after: auto; }
        h1 { margin: 24px 0 10px; font-size: 64px; line-height: 1.02; letter-spacing: -2px; }
        p { margin: 0 0 40px; }
        small { font-weight: 700; letter-spacing: 2px; }
        strong { display: inline-block; padding: 15px 28px; border-radius: 12px; background: #fff; font-size: 40px; }
        .examples { background: #153b32; color: #eef6f1; }
        .examples strong { background: #28584a; color: #fff; }
        .practice { background: #f7edda; color: #3b2a14; }
      </style>
      <section><small>АЛГЕБРА · 8 КЛАСС</small><h1>Линейная функция</h1><p>От формулы к графику</p><strong>y = kx + b</strong></section>
      <section class="examples"><small>НАКЛОН ПРЯМОЙ</small><h1>Что меняет k?</h1><p>При положительном k прямая идёт вверх слева направо.</p><strong>y = 2x + 1</strong></section>
      <section class="practice"><small>ЗАДАНИЕ</small><h1>Постройте график</h1><p>Найдите y при x = 0 и x = 2. Соедините две точки.</p><strong>y = −x + 3</strong></section>
      </html>`);
    return await page.pdf({ printBackground: true, preferCSSPageSize: true });
  } finally {
    await page.close();
  }
}
