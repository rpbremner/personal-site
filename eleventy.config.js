const WORDS_PER_MINUTE = 230;

const byDateDesc = (a, b) => b.date - a.date;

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

  // In a newest-first collection, the older item comes after the current one.
  eleventyConfig.addFilter("olderItem", (items, url) => {
    const i = (items || []).findIndex((item) => item.url === url);
    return i >= 0 ? items[i + 1] : undefined;
  });
  eleventyConfig.addFilter("newerItem", (items, url) => {
    const i = (items || []).findIndex((item) => item.url === url);
    return i > 0 ? items[i - 1] : undefined;
  });

  return {
    dir: { input: "src", includes: "_includes", data: "_data", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
  };
}
