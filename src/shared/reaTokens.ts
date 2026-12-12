/**
 * Authentic Google Home 4.42.29.0 (versionCode 30597588) tokens, strings,
 * SVG vector drawables, and DEX evidence extracted using REA 7.1.0 + Apktool 3.0.3.
 */

export const REA_EVIDENCE_SUMMARY = {
  packageName: "com.google.android.apps.chromecast.app",
  versionName: "4.42.29.0",
  versionCode: "30597588",
  minSdk: 32,
  targetSdk: 37,
  apkSha256: "6c38085f26a310b209e65eeac3d9868787ca980ae71ad161da90004ad034c53a",
  reaVersion: "7.1.0",
  jadxEngine: "jadx-headless-mcp 0.8.0",
  apktoolVersion: "3.0.3",
  totalClasses: 55748,
  totalResources: 7933,
  manifestComponents: 296,
  flutterDetected: false,
  keyDiscoveredClasses: [
    "com.google.android.apps.chromecast.app.DiscoveryActivity",
    "com.google.android.apps.chromecast.app.homemanagement.containers.dashboard.autofavorites.AutoFavoritesWorker",
    "com.google.android.apps.chromecast.app.appwidget.favorites.FavoritesWidgetReceiver",
    "com.google.android.apps.chromecast.app.energy.schedules.ThermostatScheduleActivity",
    "com.google.android.apps.chromecast.app.remotecontrol.safety.LockProximityUnlockActivity",
    "com.google.android.gms.cast.internal.CastEurekaInfo",
    "com.google.android.gms.mdns.MdnsServiceInfo",
  ],
} as const;

/** Official Google Home System (ghs_ref_palette_*) Material 3 color tokens from res/values/colors.xml */
export const GHS_PALETTE = {
  dark: {
    bg: "#131314",
    surface: "#1f1f1f", // gm3_ref_palette_neutral10
    surfaceElevated: "#2d2f33", // ghs_ref_palette_dark_surface_at_plus_two
    surfaceHigh: "#303030", // gm3_ref_palette_neutral20
    textPrimary: "#e3e3e3", // gm3_ref_palette_neutral90
    textSecondary: "#9aa0a6",
    outline: "#3c4043",
    // Default active (switches, active nav, cast)
    activeContainer: "#404658", // ghs_ref_palette_default_active_a2_30
    activeAccent: "#b0c5ff", // ghs_ref_palette_default_active_a1_80
    onActive: "#d9e2ff", // ghs_ref_palette_default_active_a1_90
    // Lighting (warm gold)
    lightingContainer: "#50462a", // ghs_ref_palette_lighting_a2_30
    lightingFill: "#745b00", // ghs_ref_palette_lighting_a1_40
    lightingAccent: "#f1c100", // ghs_ref_palette_lighting_a1_80
    onLighting: "#ffe082", // ghs_ref_palette_lighting_a1_90
    // Thermostat Heating (terracotta)
    heatingContainer: "#5d4035", // ghs_ref_palette_heating_a2_30
    heatingAccent: "#ff8b5b", // ghs_ref_palette_heating_a1_70
    onHeating: "#ffdbcd", // ghs_ref_palette_heating_a1_90
    // Thermostat Cooling (sky blue)
    coolingContainer: "#3a4857", // ghs_ref_palette_cooling_a2_30
    coolingAccent: "#94ccff", // ghs_ref_palette_cooling_a1_80
    onCooling: "#cce5ff", // ghs_ref_palette_cooling_a1_90
    // Climate Eco (sage teal)
    ecoContainer: "#324b4a", // ghs_ref_palette_climate_energy_a2_30
    ecoAccent: "#cce8e6", // ghs_ref_palette_climate_energy_a1_90
    // Caution / Unlocked state (amber)
    cautionContainer: "#58432c", // ghs_ref_palette_caution_a2_30
    cautionAccent: "#ffdcb8", // ghs_ref_palette_caution_a1_90
    // Entertainment / Cast playing (berry)
    castContainer: "#5a3f49", // ghs_ref_palette_entertainment_a2_30
    castAccent: "#ffd9e5", // ghs_ref_palette_entertainment_a1_90
  },
  light: {
    bg: "#f8f9fa",
    surface: "#fdfcfb", // gm3_ref_palette_neutral99
    surfaceElevated: "#f2f2f2", // gm3_ref_palette_neutral95
    surfaceHigh: "#e8eaed",
    textPrimary: "#1f1f1f",
    textSecondary: "#5f6368",
    outline: "#dadce0",
    activeContainer: "#d9e2ff", // ghs_ref_palette_default_active_a1_90
    activeAccent: "#0256cf", // ghs_ref_palette_default_active_a1_40
    onActive: "#001945",
    lightingContainer: "#ffefc9", // ghs_ref_palette_lighting_a2_95
    lightingFill: "#ffe082", // ghs_ref_palette_lighting_a1_90
    lightingAccent: "#745b00", // ghs_ref_palette_lighting_a1_40
    onLighting: "#3b2e00",
    heatingContainer: "#ffede6", // ghs_ref_palette_heating_a2_95
    heatingAccent: "#c74d1b", // ghs_ref_palette_heating_a1_49
    onHeating: "#380c00",
    coolingContainer: "#e7f2ff", // ghs_ref_palette_cooling_a2_95
    coolingAccent: "#004a77", // ghs_ref_palette_cooling_a1_30
    onCooling: "#001d33",
    ecoContainer: "#daf6f4", // ghs_ref_palette_climate_energy_a2_95
    ecoAccent: "#324b4a",
    cautionContainer: "#ffeede", // ghs_ref_palette_caution_a2_95
    cautionAccent: "#895100", // ghs_ref_palette_caution_a1_40
    castContainer: "#ffecf1", // ghs_ref_palette_entertainment_a2_95
    castAccent: "#a0376b", // ghs_ref_palette_entertainment_a1_40
  },
} as const;

export const LIGHT_SWATCHES = [
  { label: "Warm Candle", hex: "#ffb74d", tempK: 2200 },
  { label: "Soft Warm", hex: "#ffe082", tempK: 2700 },
  { label: "Daylight", hex: "#fff8e1", tempK: 4500 },
  { label: "Cool White", hex: "#e1f5fe", tempK: 6000 },
  { label: "Sunset Coral", hex: "#ff8a65" },
  { label: "Ocean Blue", hex: "#64b5f6" },
  { label: "Lavender", hex: "#ba68c8" },
  { label: "Emerald", hex: "#4db6ac" },
] as const;

/** Exact 960x960 SVG paths from Google Home 4.42.29.0 res/drawable/gs_*_vd_theme_24.xml */
export const GHS_ICONS = {
  homeLogo:
    "M480,533ZM240,840q-50,0-85-35t-35-85V480q0-24 9-46t26-39L395,155q17-18 39.5-26.5T480,120t45,8.5T565,155L805,395q17,17 26,39t9,46V720q0,50-35,85t-85,35H240Zm0-80H720q17,0 28.5-11.5T760,720V480q0-8-3-15t-9-13L595,298l-59,58L680,500V680H280V500L538,242l-30-30q-8-8-15.5-10T480,200t-12.5,2T452,212L212,452q-6,6-9,13t-3,15V720q0,17 11.5,28.5T240,760ZM360,600H600V533L480,413L360,533v67Z",
  starFilled:
    "M233,840l65-281L80,370l288-25L480,80L592,345l288,25L662,559l65,281L480,691L233,840Z",
  starOutline:
    "M354,673l126-76l126,77L573,530l111-96L538,421L480,285L422,420L276,433l111,97L354,673ZM233,840l65-281L80,370l288-25L480,80L592,345l288,25L662,559l65,281L480,691L233,840ZM480,490Z",
  devices:
    "M480,420ZM80,800V720H480v80H80ZM200,680q-33,0-56.5-23.5T120,600V240q0-33 23.5-56.5T200,160H760q33,0 56.5,23.5T840,240H200V600H480v80H200Zm600,40V400H640V720H800ZM620,800q-25,0-42.5-17.5T560,740V380q0-25 17.5-42.5T620,320H820q25,0 42.5,17.5T880,380V740q0,25-17.5,42.5T820,800H620ZM720,500q13,0 21.5-9t8.5-21q0-13-8.5-21.5T720,440q-12,0-21,8.5T690,470q0,12 9,21t21,9Zm0,60Z",
  automationFilled:
    "M296,690q-42,35-87.5,32T129,691T82.5,617.5T99,524l75-124q-25-22-39.5-53T120,280q0-66 47-113t113-47t113,47t47,113T393,393T280,440q-9,0-18-1t-17-3L168,566q-11,18-7,35.5T178,630t31,12.5T244,630L664,269q42-35 88-31.5T832,269t46,73.5T861,436L786,560q25,22 39.5,53T840,680q0,66-47,113T680,840T567,793T520,680t47-113t113-47q9,0 17.5,1t16.5,3l78-130q11-18 7-35.5T782,330t-31-12.5T716,330L296,690Z",
  automationOutline:
    "M296,690q-42,35-87.5,32T129,691T82.5,617.5T99,524l75-124q-25-22-39.5-53T120,280q0-66 47-113t113-47t113,47t47,113T393,393T280,440q-9,0-18-1t-17-3L168,566q-11,18-7,35.5T178,630t31,12.5T244,630L664,269q42-35 88-31.5T832,269t46,73.5T861,436L786,560q25,22 39.5,53T840,680q0,66-47,113T680,840T567,793T520,680t47-113t113-47q9,0 17.5,1t16.5,3l78-130q11-18 7-35.5T782,330t-31-12.5T716,330L296,690Zm40.5-353.5Q360,313 360,280t-23.5-56.5T280,200t-56.5,23.5T200,280t23.5,56.5T280,360t56.5-23.5Zm400,400Q760,713 760,680t-23.5-56.5T680,600t-56.5,23.5T600,680t23.5,56.5T680,760t56.5-23.5ZM280,280ZM680,680Z",
  history:
    "M480,840q-138,0-240.5-91.5T122,520h82q14,104 92.5,172T480,760q117,0 198.5-81.5T760,480T678.5,281.5T480,200q-69,0-129,32T250,320H360v80H120V160h80v94q51-64 124.5-99T480,120q75,0 140.5,28.5t114,77t77,114T840,480T811.5,620.5t-77,114t-114,77T480,840ZM592,648L440,496V280h80V464L648,592l-56,56Z",
  settingsFilled:
    "M370,880L354,752q-13-5-24.5-12T307,725L188,775L78,585l103-78q-1-7-1-13.5t0-13.5t0-13.5t1-13.5L78,375L188,185l119,50q11-8 23-15t24-12L370,80H590l16,128q13,5 24.5,12T653,235l119-50L882,375L779,453q1,7 1,13.5t0,13.5t0,13.5T778,507l103,78L771,775L653,725q-11,8-23,15t-24,12L590,880H370ZM482,620q58,0 99-41t41-99t-41-99t-99-41q-59,0-99.5,41T342,480t40.5,99T482,620Z",
  settingsOutline:
    "M370,880L354,752q-13-5-24.5-12T307,725L188,775L78,585l103-78q-1-7-1-13.5t0-13.5t0-13.5t1-13.5L78,375L188,185l119,50q11-8 23-15t24-12L370,80H590l16,128q13,5 24.5,12T653,235l119-50L882,375L779,453q1,7 1,13.5t0,13.5t0,13.5T778,507l103,78L771,775L653,725q-11,8-23,15t-24,12L590,880H370Zm70-80h79l14-106q31-8 57.5-23.5T639,633l99,41l39-68l-86-65q5-14 7-29.5t2-31.5t-2-31.5T691,419l86-65l-39-68l-99,42q-22-23-48.5-38.5T533,266L520,160H441L427,266q-31,8-57.5,23.5T321,327l-99-41l-39,68l86,64q-5,15-7,30t-2,32q0,16 2,31t7,30l-86,65l39,68l99-42q22,23 48.5,38.5T427,694l13,106Zm42-180q58,0 99-41t41-99t-41-99t-99-41q-59,0-99.5,41T342,480t40.5,99T482,620Zm-2-140Z",
  lightbulbFilled:
    "M423.5,856.5Q400,833 400,800H560q0,33-23.5,56.5T480,880t-56.5-23.5ZM320,760V680H640v80H320Zm10-120q-69-41-109.5-110T180,380q0-125 87.5-212.5T480,80t212.5,87.5T780,380q0,81-40.5,150T630,640H330Z",
  lightbulbOutline:
    "M423.5,856.5Q400,833 400,800H560q0,33-23.5,56.5T480,880t-56.5-23.5ZM320,760V680H640v80H320Zm10-120q-69-41-109.5-110T180,380q0-125 87.5-212.5T480,80t212.5,87.5T780,380q0,81-40.5,150T630,640H330Zm24-80H606q45-32 69.5-79T700,380q0-92-64-156T480,160T324,224T260,380q0,54 24.5,101T354,560Zm126,0Z",
  thermostat:
    "M520,440V360H720v80H520Zm0-160V200H840v80H520ZM178.5,781.5Q120,723 120,640q0-48 21-89.5T200,480V240q0-50 35-85t85-35t85,35t35,85V480q38,29 59,70.5T520,640q0,83-58.5,141.5T320,840T178.5,781.5ZM200,640H440q0-29-12.5-54T392,544l-32-24V240q0-17-11.5-28.5T320,200t-28.5,11.5T280,240V520l-32,24q-23,17-35.5,42T200,640Z",
  lockClosed:
    "M240,880q-33,0-56.5-23.5T160,800V400q0-33 23.5-56.5T240,320h40V240q0-83 58.5-141.5T480,40T621.5,98.5T680,240v80h40q33,0 56.5,23.5T800,400V800q0,33-23.5,56.5T720,880H240ZM536.5,656.5Q560,633 560,600t-23.5-56.5T480,520t-56.5,23.5T400,600t23.5,56.5T480,680t56.5-23.5ZM360,320H600V240q0-50-35-85t-85-35t-85,35t-35,85v80Z",
  lockOpen:
    "M240,320H600V240q0-50-35-85t-85-35t-85,35t-35,85H280q0-83 58.5-141.5T480,40T621.5,98.5T680,240v80h40q33,0 56.5,23.5T800,400V800q0,33-23.5,56.5T720,880H240q-33,0-56.5-23.5T160,800V400q0-33 23.5-56.5T240,320Zm0,480H720V400H240V800ZM536.5,656.5Q560,633 560,600t-23.5-56.5T480,520t-56.5,23.5T400,600t23.5,56.5T480,680t56.5-23.5ZM240,800V400V800Z",
  power:
    "M480,880q-83,0-156-31.5T197,763T111.5,636T80,480q0-84 31.5-156.5T197,197l56,56q-44,44-68.5,102T160,480q0,134 93,227t227,93t227-93t93-227q0-67-24.5-125T707,253l56-56q54,54 85.5,126.5T880,480q0,83-31.5,156T763,763T636,848.5T480,880ZM440,520V80h80V520H440Z",
  bolt: "M320,880l40-280H160L520,80h80L560,400H800L400,880H320Z",
  speaker:
    "M680,880H280q-33,0-56.5-23.5T200,800V160q0-33 23.5-56.5T280,80H680q33,0 56.5,23.5T760,160V800q0,33-23.5,56.5T680,880Zm0-80V160H280V800H680ZM536.5,336.5Q560,313 560,280t-23.5-56.5T480,200t-56.5,23.5T400,280t23.5,56.5T480,360t56.5-23.5ZM593,713q47-47 47-113T593,487T480,440T367,487T320,600t47,113t113,47t113-47ZM423.5,656.5Q400,633 400,600t23.5-56.5T480,520t56.5,23.5T560,600t-23.5,56.5T480,680t-56.5-23.5ZM280,160V800V160Z",
  castFilled:
    "M80,800V680q50,0 85,35t35,85H80Zm200,0q0-83-58.5-141.5T80,600V520q117,0 198.5,81.5T360,800H280Zm160,0q0-75-28.5-140.5t-77-114t-114-77T80,440V360q91,0 171,34.5T391,489t94.5,140T520,800H440Zm160,0q0-108-41-202.5t-111.5-165T282.5,321T80,280V240q0-33 23.5-56.5T160,160H800q33,0 56.5,23.5T880,240V720q0,33-23.5,56.5T800,800H600Z",
  castOutline:
    "M480,480ZM800,800H600q0-20-1.5-40T594,720H800V240H160v46q-20-3-40-4.5T80,280V240q0-33 23.5-56.5T160,160H800q33,0 56.5,23.5T880,240V720q0,33-23.5,56.5T800,800ZM80,800V680q50,0 85,35t35,85H80Zm200,0q0-83-58.5-141.5T80,600V520q117,0 198.5,81.5T360,800H280Zm160,0q0-75-28.5-140.5t-77-114t-114-77T80,440V360q91,0 171,34.5T391,489t94.5,140T520,800H440Z",
  tv: "M160,840V760q-33,0-56.5-23.5T80,680V240q0-33 23.5-56.5T160,160H800q33,0 56.5,23.5T880,240V680q0,33-23.5,56.5T800,760v80H760l-26-80H227l-27,80H160Zm0-160H800V240H160V680ZM480,460Z",
  wifi: "M409,811q-29-29-29-71t29-71t71-29t71,29t29,71t-29,71t-71,29t-71-29ZM254,614l-84-86q59-59 138.5-93.5T480,400t171.5,35T790,530l-84,84q-44-44-102-69T480,520T356,545T254,614ZM84,444L0,360q92-94 215-147t265-53t265,53T960,360l-84,84q-77-77-178.5-120.5T480,280T262.5,323.5T84,444Z",
} as const;
