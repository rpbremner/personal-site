import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const WORDS_PER_MINUTE = 230;

const byDateDesc = (a, b) => b.date - a.date;

// Items with permalink: false have no page on this site, so previous and next links skip them.
const withPages = (items) => (items || []).filter((item) => item.url);

export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });

  eleventyConfig.addCollection("writing", (api) => api.getFilteredByGlob("src/writing/*.md").sort(byDateDesc));
  eleventyConfig.addCollection("research", (api) => api.getFilteredByGlob("src/research/*.md").sort(byDateDesc));
  eleventyConfig.addCollection("misc", (api) => api.getFilteredByGlob("src/misc/*.md").sort(byDateDesc));

  // Dates are written as YYYY-MM-DD in front matter, which Eleventy reads as UTC midnight.
  eleventyConfig.addFilter("readableDate", (date) =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date));
  eleventyConfig.addFilter("monthYear", (date) =>
    new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(date));
  eleventyConfig.addFilter("isoDate", (date) => date.toISOString().slice(0, 10));
  eleventyConfig.addFilter("year", () => String(new Date().getUTCFullYear()));

  eleventyConfig.addFilter("readingTime", (html) => {
    const words = String(html || "").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
    return `${Math.max(1, Math.round(words / WORDS_PER_MINUTE))} min read`;
  });

  eleventyConfig.addFilter("head", (items, n) => (items || []).slice(0, n));

  // Wraps the letters between the first and last of each word in <span class="sm">, so the site
  // name can set them smaller when it's on fire, leaving the first and last letters large.
  const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  eleventyConfig.addFilter("bookends", (text) =>
    String(text)
      .split(/(\s+)/)
      .map((part) => {
        const chars = [...part];
        if (!part.trim() || chars.length < 3) return escapeHtml(part);
        const middle = escapeHtml(chars.slice(1, -1).join(""));
        return escapeHtml(chars[0]) + `<span class="sm">${middle}</span>` + escapeHtml(chars[chars.length - 1]);
      })
      .join(""));

  // In a newest-first collection, the older item comes after the current one.
  eleventyConfig.addFilter("olderItem", (items, url) => {
    const list = withPages(items);
    const i = list.findIndex((item) => item.url === url);
    return i >= 0 ? list[i + 1] : undefined;
  });
  eleventyConfig.addFilter("newerItem", (items, url) => {
    const list = withPages(items);
    const i = list.findIndex((item) => item.url === url);
    return i > 0 ? list[i - 1] : undefined;
  });

  // Adds a short hash of the file's contents to a stylesheet link, so after an update the browser
  // loads the new styles together with the new page instead of an older cached copy.
  eleventyConfig.addFilter("versioned", (path) => {
    const hash = createHash("sha256").update(readFileSync(new URL(`./src${path}`, import.meta.url))).digest("hex").slice(0, 10);
    return `${path}?v=${hash}`;
  });

  return {
    dir: { input: "src", includes: "_includes", data: "_data", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
  };
}
