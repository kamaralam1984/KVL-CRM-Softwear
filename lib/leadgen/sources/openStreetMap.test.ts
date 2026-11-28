import { describe, expect, it } from "vitest";
import { categoryKeyFor, parseBusinessQuery, OSM_CATEGORIES } from "./openStreetMap";
import { playFor, PLAYBOOK } from "../insights";

describe("business query parsing", () => {
  const cases: [string, string][] = [
    ["hospitals", "hospital"], ["clinics", "clinic"], ["dental clinics", "dentist"], ["diagnostic labs", "lab"],
    ["pharmacies", "pharmacy"], ["schools", "school"], ["colleges", "college"], ["coaching institutes", "coaching"],
    ["restaurants", "restaurant"], ["hotels", "hotel"], ["gyms", "gym"], ["salons", "salon"],
    ["real estate agents", "realestate"], ["builders", "builder"], ["transport companies", "transport"],
    ["factories", "manufacturing"], ["shops", "shop"], ["car dealers", "cardealer"], ["CA firms", "ca"],
    ["lawyers", "lawyer"], ["businesses", "general"],
  ];
  it.each(cases)("%s → %s", (text, key) => {
    expect(categoryKeyFor(text)).toBe(key);
    expect(OSM_CATEGORIES[key]).toBeDefined(); // every category is searchable for free
    expect(PLAYBOOK[key]).toBeDefined();       // and has a KVL sales playbook
  });

  it("splits category and city", () => {
    expect(parseBusinessQuery("dental clinics in Patna")).toEqual({ category: "dentist", city: "Patna" });
  });

  it("falls back to the general playbook for unknown business types", () => {
    expect(playFor("Tattoo studio").key).toBe("general");
    expect(playFor("Tattoo studio").play.offers[0]).toMatch(/website/i);
  });
});
