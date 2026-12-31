/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { CarInfoSchema } from "@openpit/protocol";
import type { CarInfo, SimId } from "@openpit/protocol";

const RAW_CARS: CarInfo[] = [
  // Assetto Corsa
  {
    sim: "ac",
    slug: "ks_ferrari_488_gt3",
    name: "Ferrari 488 GT3",
    carClass: "GT3",
    official: true,
    brand: "Ferrari",
    year: 2016,
  },
  {
    sim: "ac",
    slug: "ks_porsche_911_gt3_r_2016",
    name: "Porsche 911 GT3 R",
    carClass: "GT3",
    official: true,
    brand: "Porsche",
    year: 2016,
  },
  {
    sim: "ac",
    slug: "ks_ferrari_sf70h",
    name: "Ferrari SF70H",
    carClass: "Formula",
    official: true,
    brand: "Ferrari",
    year: 2017,
  },
  {
    sim: "ac",
    slug: "tatuusfa1",
    name: "Tatuus FA01",
    carClass: "Formula",
    official: true,
    brand: "Tatuus",
    year: 2014,
  },
  {
    sim: "ac",
    slug: "ks_nissan_skyline_r34",
    name: "Nissan Skyline GT-R R34 V-Spec",
    carClass: "Street",
    official: true,
    brand: "Nissan",
    year: 1999,
  },
  {
    sim: "ac",
    slug: "ks_toyota_supra_mkiv",
    name: "Toyota Supra MKIV",
    carClass: "Street",
    official: true,
    brand: "Toyota",
    year: 1994,
  },
  {
    sim: "ac",
    slug: "ks_porsche_919_hybrid_2016",
    name: "Porsche 919 Hybrid",
    carClass: "LMP/Hypercar",
    official: true,
    brand: "Porsche",
    year: 2016,
  },

  // Assetto Corsa Competizione
  {
    sim: "acc",
    slug: "ferrari_296_gt3",
    name: "Ferrari 296 GT3",
    carClass: "GT3",
    official: true,
    brand: "Ferrari",
    year: 2023,
  },
  {
    sim: "acc",
    slug: "porsche_992_gt3_r",
    name: "Porsche 911 GT3 R (992)",
    carClass: "GT3",
    official: true,
    brand: "Porsche",
    year: 2023,
  },
  {
    sim: "acc",
    slug: "mercedes_amg_gt3_evo",
    name: "Mercedes-AMG GT3 Evo",
    carClass: "GT3",
    official: true,
    brand: "Mercedes-AMG",
    year: 2020,
  },

  // iRacing
  {
    sim: "iracing",
    slug: "ferrari296gt3",
    name: "Ferrari 296 GT3",
    carClass: "GT3",
    official: true,
    brand: "Ferrari",
    year: 2023,
  },
  {
    sim: "iracing",
    slug: "dallarair18",
    name: "Dallara IR18",
    carClass: "Formula",
    official: true,
    brand: "Dallara",
    year: 2018,
  },
  {
    sim: "iracing",
    slug: "cadillacvseriesrgtp",
    name: "Cadillac V-Series.R GTP",
    carClass: "LMP/Hypercar",
    official: true,
    brand: "Cadillac",
    year: 2023,
  },
  {
    sim: "iracing",
    slug: "mx5_mx52016",
    name: "Global Mazda MX-5 Cup",
    carClass: "Street",
    official: true,
    brand: "Mazda",
    year: 2016,
  },

  // Automobilista 2
  {
    sim: "ams2",
    slug: "mercedes_amg_gt3_evo",
    name: "Mercedes-AMG GT3 Evo",
    carClass: "GT3",
    official: true,
    brand: "Mercedes-AMG",
    year: 2020,
  },
  {
    sim: "ams2",
    slug: "formula_ultimate_gen2",
    name: "Formula Ultimate Gen2",
    carClass: "Formula",
    official: true,
    year: 2024,
  },
  {
    sim: "ams2",
    slug: "porsche_963_lmdh",
    name: "Porsche 963 LMDh",
    carClass: "LMP/Hypercar",
    official: true,
    brand: "Porsche",
    year: 2023,
  },

  // rFactor 2
  {
    sim: "rf2",
    slug: "bmw_m4_gt3",
    name: "BMW M4 GT3",
    carClass: "GT3",
    official: true,
    brand: "BMW",
    year: 2022,
  },
  {
    sim: "rf2",
    slug: "tatuus_pm18",
    name: "Tatuus PM-18",
    carClass: "Formula",
    official: true,
    brand: "Tatuus",
    year: 2018,
  },
  {
    sim: "rf2",
    slug: "oreca_07_lmp2",
    name: "ORECA 07 LMP2",
    carClass: "LMP/Hypercar",
    official: true,
    brand: "ORECA",
    year: 2017,
  },

  // Le Mans Ultimate
  {
    sim: "lmu",
    slug: "ferrari_499p",
    name: "Ferrari 499P",
    carClass: "LMP/Hypercar",
    official: true,
    brand: "Ferrari",
    year: 2023,
  },
  {
    sim: "lmu",
    slug: "porsche_963",
    name: "Porsche 963",
    carClass: "LMP/Hypercar",
    official: true,
    brand: "Porsche",
    year: 2023,
  },
  {
    sim: "lmu",
    slug: "ferrari_296_lmgt3",
    name: "Ferrari 296 LMGT3",
    carClass: "GT3",
    official: true,
    brand: "Ferrari",
    year: 2024,
  },

  // Assetto Corsa EVO
  {
    sim: "ac-evo",
    slug: "porsche_911_gt3_cup_992",
    name: "Porsche 911 GT3 Cup (992)",
    carClass: "GT3",
    official: true,
    brand: "Porsche",
    year: 2024,
  },
  {
    sim: "ac-evo",
    slug: "alfa_romeo_giulia_gtam",
    name: "Alfa Romeo Giulia GTAm",
    carClass: "Street",
    official: true,
    brand: "Alfa Romeo",
    year: 2021,
  },
  {
    sim: "ac-evo",
    slug: "vw_golf_gti_mk8",
    name: "Volkswagen Golf GTI Mk8",
    carClass: "Street",
    official: true,
    brand: "Volkswagen",
    year: 2023,
  },
];

export const CANONICAL_CARS: readonly CarInfo[] = RAW_CARS.map((car) =>
  CarInfoSchema.parse(car),
);

export function getCarsForSim(sim: SimId): CarInfo[] {
  return CANONICAL_CARS.filter((car) => car.sim === sim);
}
