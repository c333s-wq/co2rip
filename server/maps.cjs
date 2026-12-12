'use strict';

// Escenarios comunitarios. Los registros siguen el formato de Hierarchy.RestoreObjects.
const vec = (x, y, z) => ({x, y, z});
const TEAM = 'TEAM DEATHMATCH';
const SOLO = 'DEATHMATCH';

function arena(id, name, mode, sky, camera, layout) {
  const capacity = mode === TEAM ? 12 : 8;
  const settings = {
    MapName: name, GameMode: mode, MaxPlayers: capacity + ' PLAYERS',
    RoundTime: '6 MINUTES', SkyBox: sky, SkyBoxFog: 0.004,
    GameModeVars: {
      Team1_Name: mode === TEAM ? 'Team Red' : 'Deathmatch',
      Team2_Name: 'Team Blue', Cooperative: false, FriendlyFire: false,
      EnableBuyMenu: true, ShowTopPlayer: true
    },
    Camera: {Position: vec(...camera.slice(0, 3)), Pitch: camera[3], Yaw: camera[4]}
  };
  const objects = [];
  function add(name, tags, pos, scale, yaw, texture) {
    objects.push({name, tags: ['Object', ...tags], pos, scale, rot: vec(0, yaw, 0), texture, scripts: []});
  }
  function box(x, y, z, w, h, d, texture, yaw = 0) {
    add('Cube', ['Cube'], vec(x, y, z), vec(w, h, d), yaw, texture);
  }
  function model(name, x, y, z, yaw = 0, size = 1) {
    add(name, ['Model'], vec(x, y, z), vec(size, size, size), yaw);
  }
  function spawn(x, z, yaw, team = 1) {
    const tag = 'Team' + team + '_Spawn';
    add(tag, ['SpawnPoint', tag], vec(x, 0.55, z), vec(1.5, 1.5, 1.5), yaw);
  }
  function perimeter(w, d, ground, wall, trim) {
    box(0, -0.5, 0, w + 2, 1, d + 2, ground);
    for (const sign of [-1, 1]) {
      box(0, 2.5, sign * (d / 2 + 0.5), w + 2, 5, 1, wall);
      box(sign * (w / 2 + 0.5), 2.5, 0, 1, 5, d, wall);
      box(0, 5.15, sign * (d / 2 + 0.5), w + 2, 0.3, 1.3, trim);
      box(sign * (w / 2 + 0.5), 5.15, 0, 1.3, 0.3, d, trim);
    }
  }
  layout({box, model, spawn, perimeter});
  return {id: String(id), name, mode, capacity, author: 'Community', preview: 'community-' + id, settings, objects};
}

const maps = [
  arena(1, 'Muelle 12', TEAM, 'Day 1', [20, 16, 20, -29, 45], ({box, model, spawn, perimeter}) => {
    perimeter(42, 54, 'Concrete_6', 'Concrete_2', 'Color_49');
    for (const s of [1, -1]) {
      const team = s === 1 ? 1 : 2;
      const paint = s === 1 ? 'Color_53' : 'Color_55';
      const cargo = s === 1 ? 'Container_01' : 'Container_02';
      for (const x of [-14, -5, 5, 14]) spawn(s*x, s*24, s === 1 ? 0 : 180, team);
      box(0, 3.9, s*26.95, 42, 1.25, 0.16, paint);
      for (const x of [-12, 0, 12]) {
        box(x, 0.013, s*15, 0.12, 0.025, 20, 'Color_51');
      }
      model(cargo, s*7, 0, s*18, 90);
      model('Container_03', s*-10, 0, s*17, 90);
      model(cargo, s*-10, 2.98, s*17, 90);
      model('Container_03', s*15, 0, s*8);
      model(cargo, s*-6, 0, s*6, 0);
      model('Container_02', s*9, 0, s*2, 90);
      for (const [x, z] of [[-16,16], [-2,13], [11,10], [-13,4], [4,5], [2,17]]) {
        model('Wood_box_02', s*x, 0, s*z, 0, 2);
        model('Wood_box_01', s*(x+1.35), 0, s*z, 12, 1.25);
      }
      // Grúas y almacenes fuera del recinto.
      for (const z of [-18, 13]) {
        box(s*27, 5, z, 10, 10, 16, 'Brick_2');
        box(s*27, 10, z, 11, 0.45, 17, 'Color_49');
        for (const dz of [-5, -2, 1, 4]) box(s*21.95, 7.6, z+dz, 0.2, 1.5, 2.2, 'Color_35');
      }
      box(s*24, 9, 0, 1.4, 18, 1.4, 'Color_52');
      box(s*20, 17.5, 0, 15, 1.1, 1.2, 'Color_52');
      box(s*25, 16, 0, 3, 2, 2, 'Color_49');
      box(s*14, 14.5, 0, 0.09, 5, 0.09, 'Color_50');
      box(s*14, 12, 0, 0.6, 0.6, 0.6, 'Color_52');
    }
    box(0, 0.68, 0, 4.5, 1.36, 2.3, 'Concrete_9');
  }),
  arena(2, 'Patio del Sol', SOLO, 'Sunset 2', [17, 14, 19, -29, 42], ({box, model, spawn, perimeter}) => {
    perimeter(42, 42, 'Tile_3', 'Stone_2', 'Wood_3');
    // Cuatro galerías de piedra en torno al patio central.
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) {
        spawn(s*18, t*18, t > 0 ? s*45 : s*135);
        box(s*13, 1.6, t*13, 4, 3.2, 4, 'Stone_4');
        box(s*13, 3.35, t*13, 4.5, 0.3, 4.5, 'Wood_4');
        model('Tree 2', s*13, 3.4, t*13, 0, 1.6);
        box(s*6, 0.7, t*10, 5, 1.4, 1.6, 'Stone_5');
        box(s*10, 0.7, t*6, 1.6, 1.4, 5, 'Stone_5');
        model('Wood_box_02', s*5, 0, t*5, 25, 2);
      }
      spawn(0, 18*s, s === 1 ? 0 : 180);
      spawn(18*s, 0, s*90);
      for (const i of [-8, -3, 3, 8]) {
        box(i, 2, s*15, 1, 4, 1, 'Brick_4');
        box(s*15, 2, i, 1, 4, 1, 'Brick_4');
        box(i, 3.8, s*15, 1.45, 0.45, 1.45, 'Color_47');
        box(s*15, 3.8, i, 1.45, 0.45, 1.45, 'Color_47');
      }
      box(0, 4.2, s*17.8, 21, 0.45, 6.7, 'Wood_4');
      box(s*17.8, 4.2, 0, 6.7, 0.45, 21, 'Wood_4');
      box(0, 1.35, s*12, 4, 2.7, 1, 'Stone_9');
      box(s*12, 1.35, 0, 1, 2.7, 4, 'Stone_9');
      for (const i of [-18, -9, 2, 16]) {
        model('Tree', i, 2, s*24, 0, 1.6);
        model('Tree 2', s*24, 2, i, 0, 1.6);
      }
    }
    box(0, 0.55, 0, 5.6, 1.1, 5.6, 'Stone_1');
    box(0, 1.12, 0, 5.3, 0.06, 5.3, 'Color_42');
    box(0, 2.4, 0, 1.5, 3, 1.5, 'Stone_2');
    box(0, 4, 0, 3.4, 0.5, 3.4, 'Stone_1');
  }),
  arena(3, 'Azoteas', TEAM, 'Day 3', [19, 17, 21, -28, 44], ({box, model, spawn, perimeter}) => {
    perimeter(52, 48, 'Concrete_4', 'Concrete_3', 'Color_30');
    for (const s of [-1, 1]) {
      const paint = s === 1 ? 'Color_48' : 'Color_35';
      for (const z of [-17, -8, 8, 17]) spawn(s*23, s*z, s*90, s === 1 ? 1 : 2);
      box(s*19, 2.4, s*10, 2, 4.8, 11, 'Concrete_9');
      box(s*19, 4.7, s*10, 2.4, 0.7, 11.4, paint);
      box(s*17, 1.4, s*-9, 3, 2.8, 10, 'Concrete_9');
      box(s*17, 2.8, s*-9, 3.2, 0.5, 10.2, paint);
      for (let i=0; i<10; i++) {
        const height = 0.3 * (i+1);
        box(s*(15-i*0.6), height/2, s*18, 0.6, height, 5, 'Concrete_1');
      }
      box(s*4.5, 1.5, s*18, 9.6, 3, 5, 'Concrete_1');
      box(s*4.5, 3.55, s*15.65, 9.6, 1.1, 0.3, paint);
      box(s*6, 1.7, s*6, 8, 3.4, 2.5, 'Brick_3');
      box(s*3, 2, s*0.5, 2.5, 4, 6.5, 'Concrete_3');
      model('Container_03', s*11, 0, s*-6);
      model('Wood_box_02', s*10, 0, s*10, 0, 2);
      model('Wood_box_02', s*-6, 0, s*12, -10, 2);
      for (const n of [-2,-1,0,1,2]) {
        const height = 9 + ((n+3)*11 % 15);
        for (const axis of [-1, 1]) {
          const x = axis > 0 ? s*35 : n*13, z = axis > 0 ? n*13 : s*35;
          box(x, height/2, z, 11, height, 11, n % 2 ? 'Color_43' : 'Color_31');
          for (let y=6; y<height; y+=3) box(x, y, z, 11.1, 1.6, 11.1, 'Color_35');
        }
      }
    }
  })
];

module.exports = {maps, TEAM, SOLO};
