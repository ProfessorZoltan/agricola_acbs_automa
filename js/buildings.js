/*
 * Special building catalog for the solo companion (EDP's solo rules).
 *
 * Data is taken from the rulebook appendix (cost, point value, placement).
 * Summaries are short paraphrases for quick reference at the table.
 *
 * place:
 *   empty          any farm space without a building
 *   cottage        must replace the Cottage
 *   stall          must replace a stall (incl. Cow Stall / Pig Stall)
 *   regularStable  must replace a regular stable (not the Open Stable)
 *   corner         one of the 4 corners of the farm
 *   bottom         bottom row (next to the road)
 *   nextToCottage  orthogonally adjacent to the Cottage
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  else root.ACBS_BUILDINGS = data;
})(typeof self !== 'undefined' ? self : this, function () {
  const B = (id, name, cost, pts, place, summary, extra) =>
    Object.assign({ id, name, cost, pts, place, summary, basic: false }, extra || {});

  const list = [
    // ---- Basic special buildings (always in play) ----
    B('halfTimbered', 'Half-Timbered House', { wood: 3, stone: 2, reed: 1 }, '5', 'cottage',
      'Upgrades the Cottage. Holds 2 animals of one type.', { basic: true }),
    B('storage', 'Storage', { wood: 2, reed: 1 }, '½ / resource', 'empty',
      'Scores ½ point per building resource in your supply. Holds no animals.', { basic: true }),
    B('shelter', 'Shelter', { wood: 2, stone: 1 }, '0', 'empty',
      'On build: gain 1 animal of your choice. Holds 1 animal.', { basic: true }),
    B('openStable', 'Open Stable', { wood: 3 }, '2', 'stall',
      'Replaces a stall (tile returns to supply). On build: gain 1 cow or 1 horse. Holds 5 of one type.',
      { basic: true, alt: [{ stone: 3 }] }),

    // ---- Special buildings (green back) ----
    B('animalTrader', 'Animal Trader', { wood: 2, reed: 2 }, '3', 'empty',
      'Work phase, any number of times: trade 2 animals of different types for 1 of a third type. Holds 2 of one type.'),
    B('assemblyHall', 'Assembly Hall', { wood: 3, reed: 1 }, '2', 'empty',
      'Any time: give the opponent 1 unused border, then build 1 of your borders for free. Holds no animals.'),
    B('barn', 'Barn', { wood: 3 }, '0', 'empty',
      'Your next stall is upgraded to a stable for free (once). Holds 1 animal.'),
    B('breedingStation', 'Breeding Station', { wood: 2, stone: 3 }, '0', 'empty',
      'After round 8 you get one extra breeding phase. Holds 2 of one type.'),
    B('buildingFirm', 'Building Firm', { wood: 2, stone: 1 }, '2', 'empty',
      'Any time: pay 2 stone to replace a trough outside a building with a regular stall. Holds no animals.'),
    B('byreDwelling', 'Byre Dwelling', { wood: 3, stone: 3, reed: 1 }, '3', 'cottage',
      'Upgrades the Cottage. Holds 4 of one type.'),
    B('carpenter', 'Carpenter', { wood: 1, stone: 1 }, '1', 'empty',
      'Any time: move your stalls and feeding troughs. Holds no animals.'),
    B('cattleFarm', 'Cattle Farm', { wood: 2, stone: 2 }, '1', 'empty',
      'Each time you add a farm expansion: may trade 1 sheep, pig or horse for 1 cow. Holds 3 cows.'),
    B('cattleMarket', 'Cattle Market', { wood: 4, stone: 1 }, '2', 'empty',
      'Any time: trade 1 reed for 1 animal of your choice. Holds 2 of one type.'),
    B('conservatory', 'Conservatory', { stone: 1 }, '1', 'empty',
      'On build: may build 1 more special building (paying its cost) adjacent to this one. Holds 1 sheep.'),
    B('cornerHouse', 'Corner House', { stone: 2, reed: 1 }, '4', 'corner',
      'Must be in a corner. You can no longer add farm expansions. Holds 3 of one type.'),
    B('cottageExtension', 'Cottage Extension', { wood: 1 }, '4', 'nextToCottage',
      'Only with your 2nd action in round 1, next to the Cottage. All later buildings must touch an existing building. Holds 3 of one type.'),
    B('countryHouse', 'Country House', { wood: 3, stone: 3 }, '1', 'empty',
      'On build: gain 1 cow and add 1 farm expansion. Holds 3 of one type.'),
    B('cowStall', 'Cow Stall', { wood: 4, reed: 1 }, '0 / 4 (11+ cows)', 'empty',
      'On build: gain 1 cow. Counts as a stall. 4 points with 11+ cows. Holds 3 cows.', { isStall: true }),
    B('dairyFarm', 'Dairy Farm', { wood: 3, reed: 1 }, '3', 'empty',
      'Keep 2 cows in each adjacent unused farm space. Holds 2 cows.'),
    B('dogHouse', 'Dog House', { wood: 1 }, '0', 'empty',
      'Keep 1 sheep in each unused space in the middle and bottom rows. Holds no animals.'),
    B('duckPond', 'Duck Pond', {}, '1', 'empty',
      'Requires 6+ unused farm spaces. On build: gain 1 reed. Holds no animals.'),
    B('estate', 'Estate', { stone: 2, reed: 1 }, '0 / 3 (5+ special bldgs)', 'empty',
      'On build: gain 1 horse. 3 points with 5+ special buildings. Holds 2 horses.'),
    B('farmShop', 'Farm Shop', { wood: 1 }, '0', 'bottom',
      'Bottom row only. On build: gain 1 building resource and 1 animal of your choice. Holds 1 sheep.'),
    B('farmWell', 'Farm Well', { wood: 1, stone: 2 }, '0', 'empty',
      'Start of rounds 6, 7 and 8: place 1 free feeding trough. Holds no animals.'),
    B('feedStorehouse', 'Feed Storehouse', { wood: 1, reed: 1 }, '0 / 3 (5+ troughs)', 'empty',
      'On build: place 1 free feeding trough. 3 points with 5+ troughs. Holds no animals.'),
    B('feedingStation', 'Feeding Station', { wood: 2 }, '0', 'empty',
      'Pastures without a trough hold 1 extra animal. Holds 1 animal.'),
    B('fenceBuilder', 'Fence Builder', { stone: 1, reed: 1 }, '0', 'empty',
      'On build: place any number of borders for 1 wood each. Holds 1 animal.'),
    B('fertilityCenter', 'Fertility Center', { stone: 2 }, '0', 'empty',
      'Only 1 animal of a type is needed to breed. Holds no animals.'),
    B('flooringExpert', 'Flooring Expert', { stone: 1, reed: 1 }, '0', 'empty',
      'On build: gain 1 pig or 1 cow. Holds no animals.'),
    B('fodderBeet', 'Fodder Beet Field', {}, '0', 'empty',
      'Requires 2+ of every animal type. On build: gain 1 of each type. Holds no animals.'),
    B('hayRack', 'Hay Rack', { wood: 3, reed: 1 }, '0', 'empty',
      'On build: gain 1 sheep, 1 cow and 1 horse. Holds no animals.'),
    B('hayrick', 'Hayrick', {}, '1', 'empty',
      'Your stables may hold 3 + 3 animals of two types instead of 5 of one. Holds no animals.'),
    B('homeDepot', 'Home Depot', { stone: 2 }, '1', 'empty',
      'When you use Building Resources, also take 1 wood from the 3 Wood space. Holds 1 horse.'),
    B('homeWorkshop', 'Home Workshop', { wood: 2, reed: 1 }, '1', 'empty',
      'Before each breeding phase: may build 1 stall for 3 stone + 1 reed. Holds no animals.'),
    B('inn', 'Inn', { stone: 2, pig: 1, cow: 1 }, '4', 'empty',
      'Costs 1 pig and 1 cow. On build: gain 1 horse. Holds 2 pigs.'),
    B('joinery', 'Joinery', { stone: 1, reed: 1 }, '0', 'empty',
      'Before each breeding phase: may build 1 feeding trough for 2 wood. Holds no animals.'),
    B('largeExtension', 'Large Extension', { wood: 3 }, '2 / adjacent bldg', 'empty',
      '2 points per orthogonally adjacent building. Holds 2 of one type.'),
    B('logHouse', 'Log House', { wood: 2, reed: 1 }, '0 / 4 (4+ wood)', 'cottage',
      'Upgrades the Cottage. 4 points with 4+ wood left. Holds 4 of one type.'),
    B('manor', 'Manor', { wood: 1, stone: 3 }, '7 − 2 / bottom-row bldg', 'empty',
      '7 points minus 2 per building in the bottom row (incl. Cottage). Holds 2 of one type.'),
    B('materialsOutlet', 'Materials Outlet', { reed: 1 }, '7', 'regularStable',
      'Replaces a regular stable (tile returns as a stall). On build: gain 4 wood and 3 stone. Holds 1 horse.'),
    B('office', 'Office', { wood: 2, stone: 2 }, '6 − 2 / top-row bldg', 'empty',
      '6 points minus 2 per building in the top row. Holds 2 horses.'),
    B('organicFarm', 'Organic Farm', { wood: 2, stone: 3, reed: 1 }, '4', 'empty',
      'On build: each pasture with exactly 1 animal gains 1 more of that type. Holds no animals.'),
    B('pen', 'Pen', { wood: 2 }, '0', 'empty',
      'Animals kept here do not score. Holds 4 of one type.'),
    B('pigStall', 'Pig Stall', { wood: 4, reed: 1 }, '0 / 4 (13+ pigs)', 'empty',
      'On build: gain 1 pig. Counts as a stall. 4 points with 13+ pigs. Holds 3 pigs.', { isStall: true }),
    B('ranch', 'Ranch', { wood: 2, stone: 3 }, '2', 'empty',
      'Each newborn horse: place 1 border from your supply for free. Holds 2 horses.'),
    B('rearingStation', 'Rearing Station', { wood: 2, reed: 1 }, '1', 'empty',
      'Holds 1 of each type; must be emptied before each breeding phase.'),
    B('reedHut', 'Reed Hut', { wood: 1, reed: 3 }, '0', 'empty',
      'On build: get the 3 reed back. Holds 3 of one type.'),
    B('sawmill', 'Sawmill', { stone: 5 }, '4', 'empty',
      'Troughs, stables and special buildings cost 1 less wood. Holds no animals.'),
    B('servantsHut', "Servant's Hut", { wood: 2 }, '0', 'empty',
      'On build: place 2 borders for free, and may pay 2 wood for 1 feeding trough. Holds 1 animal.'),
    B('smallExtension', 'Small Extension', { stone: 1 }, '2 / adjacent bldg', 'empty',
      '2 points per orthogonally adjacent building. Holds 2 of one type.'),
    B('stewardsOffice', "Steward's Office", { wood: 4, stone: 3, reed: 2 }, '−3', 'empty',
      'End of each work phase: use 1 unoccupied action space without a worker. Holds 1 animal.'),
    B('stoneCarver', 'Stone Carver', { wood: 5 }, '2 / stone on it', 'empty',
      'End of each round: may place 1 stone here; 2 points each. Holds no animals.'),
    B('stud', 'Stud', { wood: 1, stone: 3, reed: 1 }, '3', 'empty',
      'Keep 2 horses in each adjacent unused farm space. Holds 2 horses.'),
    B('timberShop', 'Timber Shop', { stone: 2 }, '1', 'empty',
      'Once per round, when the top 4 action spaces are all occupied: gain 3 wood. Holds no animals.'),
    B('tradingStation', 'Trading Station', { wood: 1, stone: 2 }, '1', 'empty',
      'Before each breeding phase: may pay 2 different building resources for 1 animal. Holds 1 cow.'),
    B('wildBoarPen', 'Wild Boar Pen', { wood: 2 }, '0', 'empty',
      'Keep 1 pig in each unused top-row space. Holds 2 pigs.'),
    B('woodshop', 'Woodshop', { wood: 2, stone: 2 }, '1', 'empty',
      'Every new border you get may be built immediately for free. Holds 2 of one type.'),
    B('workshop', 'Workshop', { wood: 2, stone: 1 }, '2', 'empty',
      'Each "Stall" action: also place up to 2 borders for free. Holds 1 animal.'),
  ];

  const byId = {};
  list.forEach((b) => { byId[b.id] = b; });
  return { list, byId };
});
