import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  LogIn,
  LogOut,
  Radio,
  RotateCcw,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {
  auth,
  clearFirestoreTestRunsForCurrentUser,
  fetchUserProfileFromFirestore,
  isAndroidStandaloneApkWebView,
  LIVE_WEB_AUTH_URL,
  loadClientCampaignFromFirestore,
  lockUserToPanchayatInFirestore,
  onAuthStateChanged,
  saveClientCampaignToFirestore,
  signInWithGoogleAndInitProfile,
  signOut,
  User,
  UserProfileRecord,
} from './firebase';
import {
  AppRoute,
  CandidateInfo,
  FamilySummary,
  ParchiSettings,
  PhuleraDataset,
  PlanItem,
  SideKey,
  VoterLeaning,
} from './types/sarpanch';
import {
  buildFamilySummaries,
  buildVanshavaliTree,
  computePanchayatDemographics,
  computeVoteTally,
  filterAndSortFamilies,
} from './utils/electionEngine';
import { generateMpPanchayatDataset } from './utils/mpPanchayatGenerator';
import {
  clearAllClientPortalStorage,
  LAST_ACTIVE_PORTAL_GP_KEY,
  loadLocalCampaignOverlay,
  loadPortalPanchayatFromClientStorage,
  saveLocalCampaignOverlay,
  savePortalPanchayatToClientStorage,
  sanitizeEciCaptchaInput,
} from './utils/portalStorageEngine';
import {
  fetchEciCaptchaDirectOrNative,
  fetchFullAcBoothsClientOrCloud,
  isRunningInStandaloneAndroidApk,
  matchGpToBoothClientSide,
  verifyEciCaptchaAndBuildDatasetDirect,
} from './utils/eciDirectClient';
import { matchesSearchQuery } from './utils/hindiSearch';
import {
  AC149_BERASIA_OFFICIAL_ROLL_PARTS,
  buildOfficialRollDatasetForSelectedParts,
} from './utils/eciOfficialRollRegistry';
import {
  getDefaultBerasiaPortalReceipt,
  getDefaultBerasiaRealDataset,
  registerRealExtractedBoothPart,
} from './utils/berasiaRealData';
import {
  ExtractedEciPdfRollSummary,
  inspectEciPdfBuffer,
} from './utils/eciPdfExtractor';
import { LandingScreen } from './components/LandingScreen';
import { HomeDashboard } from './components/HomeDashboard';
import { ParivarListScreen } from './components/ParivarListScreen';
import { FamilyDetailScreen } from './components/FamilyDetailScreen';
import { ParchiSlipModal } from './components/ParchiSlipModal';
import { JanenScreen } from './components/JanenScreen';
import { PollDayScreen } from './components/PollDayScreen';
import { TeamScreen } from './components/TeamScreen';
import {
  RawDistrict,
  ResultsAndStartScreen,
} from './components/ResultsAndStartScreen';
import { LiveFeedEventItem, ReaXrayPanel } from './components/ReaXrayPanel';
import {
  ChunavScreen,
  JhalakStepsScreen,
  PickPanchayatScreen,
  PlansCheckoutScreen,
  SeatPickScreen,
  WardPickScreen,
} from './components/ChunavFlowScreens';
import {
  JatiScreen,
  MakanScreen,
  SearchScreen,
} from './components/SearchAndMakanScreens';
import {
  FastTickScreen,
  MoreScreen,
  ParchiSetScreen,
  ReferScreen,
  UmmidwarScreen,
  VanshScreen,
} from './components/MoreAndToolsScreens';
import {
  EscalatedFamiliesScreen,
  KaamScreen,
  MereChunavSheet,
  SupportChatScreen,
  VideoWalkthroughModal,
} from './components/KaamAndChatScreens';
import {
  ActiveBoothRollItem,
  BoothRollManagerScreen,
} from './components/BoothRollManagerScreen';
import bundledPlacesJson from '../public/demo/places.json';
import bundledPlansJson from '../public/demo/plans.json';
import bundledLiveSamplesJson from '../public/demo/live_samples.json';

export function App() {
  const [placesData, setPlacesData] = useState<RawDistrict[]>(
    () => ((bundledPlacesJson as any)?.d || []) as RawDistrict[]
  );
  const [plansData, setPlansData] = useState<PlanItem[]>(
    () => ((bundledPlansJson as any)?.plans || []) as PlanItem[]
  );
  const [liveSamples, setLiveSamples] = useState<Record<string, any>>(
    () => (bundledLiveSamplesJson as Record<string, any>) || {}
  );
  const [loading, setLoading] = useState(false);
  const [loadError] = useState<string | null>(null);

  const parseHashRoute = (): AppRoute | null => {
    const hash = window.location.hash.replace(/^#\/?/, '');
    if (!hash) return null;
    if (hash === 'home') return { screen: 'home' };
    if (hash === 'kaam') return { screen: 'kaam' };
    if (hash === 'escalated') return { screen: 'escalated' };
    if (hash === 'chat') return { screen: 'chat' };
    if (hash === 'result') return { screen: 'result' };
    if (hash === 'janen') return { screen: 'janen' };
    if (hash === 'poll-day' || hash === 'poll') return { screen: 'poll' };
    if (hash === 'team') return { screen: 'team' };
    if (hash === 'parivar') return { screen: 'parivar' };
    if (hash === 'parchis') return { screen: 'parchis' };
    if (hash === 'side' || hash.startsWith('side')) {
      return { screen: 'side', side: 'us' };
    }
    if (hash === 'family' || hash.startsWith('family/')) {
      const fid = hash.split('/')[1] || '2_0';
      return { screen: 'family', familyId: fid };
    }
    if (hash === 'chunav') return { screen: 'chunav' };
    if (hash === 'chunav/pick' || hash === 'pick')
      return { screen: 'pick', electionType: 'sarpanch' };
    if (hash === 'wardpick')
      return {
        screen: 'wardpick',
        gpId: 'bhopal/berasia/sooraj-pura',
        gpName: 'सूरज पुरा',
        tehsil: 'बैरसिया जनपद (AC #149)',
        district: 'भोपाल (मध्य प्रदेश)',
        voters: 3500,
        villages: ['सूरजपुरा', 'बाबूखेड़ी', 'उमरिया', 'सिंधौड़ा'],
      };
    if (hash === 'seats') return { screen: 'seats', kind: 'samiti' };
    if (hash === 'plans')
      return {
        screen: 'plans',
        title: 'गुनगा',
        subtitle: 'सरपंच चुनाव · बैरसिया जनपद, भोपाल',
        gpCount: 1,
        voters: 3086,
      };
    if (hash === 'jhalak')
      return {
        screen: 'jhalak',
        gpId: 'bhopal/berasia/sooraj-pura',
        gpName: 'सूरज पुरा',
        tehsil: 'बैरसिया जनपद (AC #149)',
        district: 'भोपाल (मध्य प्रदेश)',
        voters: 3500,
        villages: ['सूरजपुरा', 'बाबूखेड़ी', 'उमरिया', 'सिंधौड़ा'],
        step: 1,
      };
    if (hash === 'more') return { screen: 'more' };
    if (hash === 'vansh') return { screen: 'vansh' };
    if (hash === 'search') return { screen: 'search' };
    if (hash === 'makan') return { screen: 'makan' };
    if (hash === 'jati') return { screen: 'jati' };
    if (hash === 'fast' || hash === 'tick') return { screen: 'tick' };
    if (hash === 'parchi-set' || hash === 'parchiset')
      return { screen: 'parchiset' };
    if (hash === 'ummidwar') return { screen: 'ummidwar' };
    if (hash === 'refer') return { screen: 'refer' };
    if (hash === 'rolls' || hash === 'booths') return { screen: 'rolls' };
    if (hash === 'start') return { screen: 'start' };
    if (hash === 'landing') return { screen: 'landing' };
    if (hash === 'xray' || hash === 'council') return { screen: 'xray' };
    return null;
  };

  // Navigation Route (Default directly to full-fledged active HomeDashboard)
  const [route, setRoute] = useState<AppRoute>(() => {
    const fromHash = parseHashRoute();
    if (fromHash) return fromHash;
    return { screen: 'home' };
  });

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute();
      if (parsed) {
        setRoute(parsed);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [route]);

  // Live Server Sync Metadata
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveVersion, setLiveVersion] = useState(1);
  const [liveFeed, setLiveFeed] = useState<LiveFeedEventItem[]>([]);

  // Active Panchayat State (default: 100% real extracted Berasia AC #149 Parts 1-4 = 3,500 active voters)
  const [activePanchayat, setActivePanchayat] = useState<{
    id: string;
    name: string;
    tehsil: string;
    district: string;
    voters: number;
    isDemo: boolean;
    villages: string[];
    boothNames: Record<string, string>;
  }>({
    id: 'bhopal/berasia/sooraj-pura',
    name: 'सूरज पुरा',
    tehsil: 'बैरसिया जनपद (AC #149)',
    district: 'भोपाल (मध्य प्रदेश)',
    voters: 3500,
    isDemo: false,
    villages: ['सूरजपुरा', 'बाबूखेड़ी', 'उमरिया', 'सिंधौड़ा'],
    boothNames: {},
  });

  // Mutable Campaign State (synchronized with server.ts per Panchayat)
  const [leaningMap, setLeaningMap] = useState<Map<string, VoterLeaning>>(
    () => new Map()
  );
  const [turnoutSet, setTurnoutSet] = useState<Set<string>>(() => new Set());
  const [voterTagsMap, setVoterTagsMap] = useState<Map<string, string[]>>(
    () => new Map()
  );
  const [casteOverrides, setCasteOverrides] = useState<Map<string, string>>(
    () => new Map()
  );
  const [contactOverrides, setContactOverrides] = useState<
    Map<string, { name: string; phone: string }>
  >(() => new Map());
  const [escalatedFamilies, setEscalatedFamilies] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<CandidateInfo[]>([]);
  const [teamWorkers, setTeamWorkers] = useState<
    PhuleraDataset['camp']['team']
  >([]);
  const [wardAssignments, setWardAssignments] = useState<
    PhuleraDataset['camp']['wards']
  >([]);
  const [todayActivity, setTodayActivity] = useState<Record<string, number>>({});
  const [pollHideLeaning, setPollHideLeaning] = useState<boolean>(false);

  // Settings candidate editor inputs
  const [editCand1, setEditCand1] = useState('आप (उम्मीदवार)');
  const [editCand2, setEditCand2] = useState('प्रतिद्वंद्वी 1');
  const [editCand3, setEditCand3] = useState('प्रतिद्वंद्वी 2');

  // Voter Parchi Print & Poster Settings
  const [parchiSettings, setParchiSettings] = useState<ParchiSettings>({
    perPage: 4,
    showPoster: true,
    posterTagline: 'गाँव के विकास और सम्मान के लिए आपका अपना उम्मीदवार',
    symbolText: 'छाता',
  });

  // Modals & Sheets
  const [parchiModalFamilyId, setParchiModalFamilyId] = useState<string | null>(
    null
  );
  const [showMereChunavSheet, setShowMereChunavSheet] = useState(false);
  const [showVideoWalkthrough, setShowVideoWalkthrough] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(
    null
  );
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authModalError, setAuthModalError] = useState<string | null>(null);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [cloudHydratedUid, setCloudHydratedUid] = useState<string | null>(null);
  const [lastInspectedApi, setLastInspectedApi] = useState<{
    url: string;
    payload: unknown;
  } | null>(null);

  // Official ECI Portal CAPTCHA Verification -> LocalStorage Cache State (default: 100% real Berasia Parts 1-4)
  const [cachedPortalDataset, setCachedPortalDataset] =
    useState<PhuleraDataset | null>(() => getDefaultBerasiaRealDataset());
  const [officialPortalReceipt, setOfficialPortalReceipt] = useState<any | null>(
    () => getDefaultBerasiaPortalReceipt()
  );
  const [pendingPortalGp, setPendingPortalGp] = useState<{
    id: string;
    name: string;
    tehsil: string;
    district: string;
    voters?: number;
    villages: string[];
  } | null>(null);
  const [portalGpMatch, setPortalGpMatch] = useState<any | null>(null);
  const [portalCaptcha, setPortalCaptcha] = useState<{
    captchaId: string;
    dataUrl: string;
  } | null>(null);
  const [portalCaptchaInput, setPortalCaptchaInput] = useState('');
  const [portalCaptchaLoading, setPortalCaptchaLoading] = useState(false);
  const [portalVerifySubmitting, setPortalVerifySubmitting] = useState(false);
  const [portalCaptchaError, setPortalCaptchaError] = useState('');
  const [portalCaptchaSecondsLeft, setPortalCaptchaSecondsLeft] = useState(180);
  const [portalStorageTier, setPortalStorageTier] = useState<
    'indexeddb+localstorage' | 'localstorage-only' | null
  >(null);
  const [portalSelectedPartNumbers, setPortalSelectedPartNumbers] = useState<
    number[]
  >([]);
  const [portalBoothSearch, setPortalBoothSearch] = useState('');
  const [portalImportedPdfFiles, setPortalImportedPdfFiles] = useState<
    {
      name: string;
      partNumber: number | null;
      sizeKb: number;
      extractedSummary?: ExtractedEciPdfRollSummary;
    }[]
  >([]);

  // 180-second Official ECI CAPTCHA session countdown guard (recommended by LLM Council)
  useEffect(() => {
    if (!pendingPortalGp || !portalCaptcha?.captchaId) return;
    setPortalCaptchaSecondsLeft(180);
    const timer = window.setInterval(() => {
      setPortalCaptchaSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pendingPortalGp, portalCaptcha?.captchaId]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setCurrentUser(u);
      if (!u) {
        setUserProfile(null);
        setCloudSynced(false);
        setCloudHydratedUid(null);
        return;
      }
      // Restore Firestore user profile & synced campaign overrides
      fetchUserProfileFromFirestore(u.uid)
        .then((prof) => {
          if (prof) setUserProfile(prof);
        })
        .catch(() => {});

      loadClientCampaignFromFirestore(u.uid)
        .then((cloudCamp) => {
          setCloudHydratedUid(u.uid);
          if (!cloudCamp) return;
          setCloudSynced(true);
          if (cloudCamp.panchayatId !== activePanchayat.id) return;
          if (Object.keys(cloudCamp.leaningMap).length > 0) {
            setLeaningMap((prev) => {
              const next = new Map(prev);
              for (const [vid, code] of Object.entries(cloudCamp.leaningMap)) {
                if (code === 'us') {
                  next.set(vid, {
                    voter_id: vid,
                    state: 'candidate',
                    candidate_id: 1,
                    strength: 'pakka',
                  });
                } else if (code === 'undecided') {
                  next.set(vid, { voter_id: vid, state: 'undecided' });
                } else if (code === 'no_vote') {
                  next.set(vid, { voter_id: vid, state: 'no_vote' });
                } else {
                  const m = /^c(\d+)$/.exec(code);
                  if (m) {
                    next.set(vid, {
                      voter_id: vid,
                      state: 'candidate',
                      candidate_id: Number(m[1]),
                      strength: 'pakka',
                    });
                  }
                }
              }
              return next;
            });
          }
          if (Object.keys(cloudCamp.turnoutMap).length > 0) {
            setTurnoutSet((prev) => {
              const next = new Set(prev);
              for (const [vid, voted] of Object.entries(cloudCamp.turnoutMap)) {
                if (voted) next.add(vid);
              }
              return next;
            });
          }
          if (Object.keys(cloudCamp.casteMap).length > 0) {
            setCasteOverrides((prev) => {
              const next = new Map(prev);
              for (const [fid, caste] of Object.entries(cloudCamp.casteMap)) {
                next.set(fid, caste);
              }
              return next;
            });
          }
          if (Object.keys(cloudCamp.contactMap).length > 0) {
            setContactOverrides((prev) => {
              const next = new Map(prev);
              for (const [fid, phone] of Object.entries(cloudCamp.contactMap)) {
                const existing = next.get(fid);
                next.set(fid, {
                  name: existing?.name || 'मुखिया',
                  phone,
                });
              }
              return next;
            });
          }
        })
        .catch(() => {
          setCloudHydratedUid(u.uid);
        });
    });
    return () => unsub();
  }, [activePanchayat.id]);

  // Debounced Firestore cloud backup of authenticated candidate mutations (quota-safe 2s debounce)
  useEffect(() => {
    if (!currentUser || cloudHydratedUid !== currentUser.uid) return;
    const hasEdits =
      leaningMap.size > 0 ||
      turnoutSet.size > 0 ||
      casteOverrides.size > 0 ||
      contactOverrides.size > 0;
    if (!hasEdits) return;

    const timer = window.setTimeout(() => {
      const leanObj: Record<string, string> = {};
      leaningMap.forEach((v, k) => {
        if (v.state === 'candidate') {
          leanObj[k] = v.candidate_id === 1 ? 'us' : `c${v.candidate_id || 2}`;
        } else if (v.state === 'undecided' || v.state === 'no_vote') {
          leanObj[k] = v.state;
        }
      });
      const turnObj: Record<string, boolean> = {};
      turnoutSet.forEach((k) => {
        turnObj[k] = true;
      });
      const casteObj: Record<string, string> = {};
      casteOverrides.forEach((v, k) => {
        casteObj[k] = v;
      });
      const contactObj: Record<string, string> = {};
      contactOverrides.forEach((v, k) => {
        if (v.phone) contactObj[k] = v.phone;
      });

      saveClientCampaignToFirestore(currentUser.uid, {
        panchayatId: activePanchayat.id,
        panchayatName: activePanchayat.name,
        district: activePanchayat.district,
        tehsil: activePanchayat.tehsil,
        isLockedToPanchayat: true,
        version: Math.max(1, liveVersion),
        leaningMap: leanObj,
        turnoutMap: turnObj,
        contactMap: contactObj,
        casteMap: casteObj,
      })
        .then(() => setCloudSynced(true))
        .catch(() => {});
    }, 2000);

    return () => window.clearTimeout(timer);
  }, [
    currentUser,
    cloudHydratedUid,
    activePanchayat.id,
    activePanchayat.name,
    activePanchayat.district,
    activePanchayat.tehsil,
    liveVersion,
    leaningMap,
    turnoutSet,
    casteOverrides,
    contactOverrides,
  ]);

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const handleGoogleSignIn = async () => {
    setAuthSubmitting(true);
    setAuthModalError(null);
    try {
      const { user, profile } = await signInWithGoogleAndInitProfile(
        activePanchayat.id,
        activePanchayat.name
      );
      setCurrentUser(user);
      setUserProfile(profile);
      setCloudSynced(true);
      setShowLoginModal(false);
      triggerToast(
        `Google लॉगिन सफल: ${profile.displayName} (${profile.assignedPanchayatName})`
      );
    } catch (err: any) {
      const rawMsg = String(err?.message || '');
      const friendly =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Google लॉगिन विंडो बंद कर दी गई — पुनः प्रयास करें।'
          : err?.code === 'auth/popup-blocked'
            ? 'ब्राउज़र ने लॉगिन पॉपअप रोक दिया — पॉपअप अनुमति दें और फिर से क्लिक करें।'
            : err?.code === 'auth/unauthorized-domain'
              ? 'यह डोमेन Firebase में अधिकृत नहीं है — लाइव वेब ऐप (Chrome) में खोलकर लॉगिन करें।'
              : rawMsg || 'Google लॉगिन में त्रुटि हुई, कृपया पुनः प्रयास करें।';
      setAuthModalError(friendly);
      triggerToast(friendly);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleGoogleSignOut = () => {
    signOut(auth).catch(() => {});
    setCloudSynced(false);
    setUserProfile(null);
    triggerToast('Google खाते से लॉगआउट हो गया');
  };

  const handleClearAllTestRuns = async () => {
    try {
      await clearFirestoreTestRunsForCurrentUser();
    } catch {
      // Ignore if not signed in
    }
    try {
      await clearAllClientPortalStorage();
    } catch {
      // Ignore storage error
    }
    setCachedPortalDataset(null);
    setOfficialPortalReceipt(null);
    setPortalStorageTier(null);
    setPendingPortalGp(null);
    await postLiveMutation({ type: 'clear_all_test_runs' });
    setShowSettingsModal(false);
    triggerToast(
      'सभी टेस्ट रन (IndexedDB + LocalStorage + Firestore + सर्वर) 100% साफ़ कर दिए गए!'
    );
  };

  const applyServerCampaignState = (
    serverState: any,
    allowSwitchPanchayat = false
  ) => {
    if (!serverState) return;
    if (typeof serverState.version === 'number') {
      setLiveVersion(serverState.version);
    }
    if (Array.isArray(serverState.live_feed)) {
      setLiveFeed(serverState.live_feed);
    }

    // Do not apply campaign state belonging to a different Panchayat unless explicitly switching
    if (
      !allowSwitchPanchayat &&
      serverState.activePanchayat?.id &&
      serverState.activePanchayat.id !== activePanchayat.id
    ) {
      return;
    }

    if (allowSwitchPanchayat && serverState.activePanchayat) {
      setActivePanchayat({
        id: serverState.activePanchayat.id || 'bhopal/berasia/sooraj-pura',
        name: serverState.activePanchayat.name || 'सूरज पुरा',
        tehsil: serverState.activePanchayat.tehsil || 'बैरसिया जनपद (AC #149)',
        district: serverState.activePanchayat.district || 'भोपाल (मध्य प्रदेश)',
        voters: Number(serverState.activePanchayat.voters) || 3500,
        isDemo: false,
        villages: serverState.activePanchayat.villages || [
          'सूरजपुरा',
          'बाबूखेड़ी',
          'उमरिया',
          'सिंधौड़ा',
        ],
        boothNames: serverState.activePanchayat.boothNames || {},
      });
    }

    const lMap = new Map<string, VoterLeaning>();
    for (const l of serverState.leaning || []) {
      lMap.set(l.voter_id, { ...l });
    }
    setLeaningMap(lMap);

    const tSet = new Set<string>();
    for (const t of serverState.turnout || []) {
      if (t.voted) tSet.add(t.voter_id);
    }
    setTurnoutSet(tSet);

    const vtMap = new Map<string, string[]>();
    for (const vt of serverState.voter_tags || []) {
      const existing = vtMap.get(vt.voter_id) || [];
      if (!existing.includes(vt.tag_id)) {
        existing.push(vt.tag_id);
      }
      vtMap.set(vt.voter_id, existing);
    }
    setVoterTagsMap(vtMap);

    const cMap = new Map<string, string>();
    for (const [k, v] of Object.entries(serverState.caste_overrides || {})) {
      cMap.set(k, String(v));
    }
    setCasteOverrides(cMap);

    const ctMap = new Map<string, { name: string; phone: string }>();
    for (const [k, v] of Object.entries(serverState.contact_overrides || {})) {
      const val = v as { name: string; phone: string };
      if (val && val.name) ctMap.set(k, val);
    }
    setContactOverrides(ctMap);

    if (Array.isArray(serverState.escalated_families)) {
      setEscalatedFamilies(serverState.escalated_families);
    }
    if (Array.isArray(serverState.candidates)) {
      setCandidates(serverState.candidates);
      const c1 = serverState.candidates.find((c: any) => c.id === 1);
      const c2 = serverState.candidates.find((c: any) => c.id === 2);
      const c3 = serverState.candidates.find((c: any) => c.id === 3);
      if (c1) setEditCand1(c1.name);
      if (c2) setEditCand2(c2.name);
      if (c3) setEditCand3(c3.name);
    }
    if (Array.isArray(serverState.team)) {
      setTeamWorkers(serverState.team);
    }
    if (Array.isArray(serverState.wards)) {
      setWardAssignments(serverState.wards);
    }
    if (serverState.today) {
      setTodayActivity({ ...serverState.today });
    }
  };

  const hydrateCampaignStateFromDataset = (data: PhuleraDataset) => {
    const lMap = new Map<string, VoterLeaning>();
    for (const l of data.camp.leaning || []) {
      lMap.set(l.voter_id, { ...l });
    }
    setLeaningMap(lMap);

    const tSet = new Set<string>();
    for (const t of data.camp.turnout || []) {
      if (t.voted) tSet.add(t.voter_id);
    }
    setTurnoutSet(tSet);

    const vtMap = new Map<string, string[]>();
    for (const vt of data.camp.voter_tags || []) {
      const existing = vtMap.get(vt.voter_id) || [];
      if (!existing.includes(vt.tag_id)) {
        existing.push(vt.tag_id);
      }
      vtMap.set(vt.voter_id, existing);
    }
    setVoterTagsMap(vtMap);

    setCasteOverrides(new Map());
    setContactOverrides(new Map());
    setEscalatedFamilies([]);
    const cands = [...(data.camp.candidates || [])];
    setCandidates(cands);
    const c1 = cands.find((c) => c.id === 1);
    const c2 = cands.find((c) => c.id === 2);
    const c3 = cands.find((c) => c.id === 3);
    if (c1) setEditCand1(c1.name);
    if (c2) setEditCand2(c2.name);
    if (c3) setEditCand3(c3.name);

    setTeamWorkers([...(data.camp.team || [])]);
    setWardAssignments([...(data.camp.wards || [])]);
    setTodayActivity({ ...(data.today || {}) });
  };

  // Restore any user-made Offline Campaign Overlay mutations (leaning, turnout, tags, phone numbers, castes)
  const hydrateLocalOverlayForGp = async (gpId: string) => {
    try {
      const overlay = await loadLocalCampaignOverlay(gpId);
      if (!overlay) return;
      if (Array.isArray(overlay.leaning) && overlay.leaning.length > 0) {
        const lMap = new Map<string, VoterLeaning>();
        for (const l of overlay.leaning) {
          lMap.set(l.voter_id, { ...l });
        }
        setLeaningMap(lMap);
      }
      if (Array.isArray(overlay.turnout)) {
        setTurnoutSet(new Set(overlay.turnout));
      }
      if (overlay.voterTags && typeof overlay.voterTags === 'object') {
        const vtMap = new Map<string, string[]>();
        for (const [k, v] of Object.entries(overlay.voterTags)) {
          if (Array.isArray(v)) vtMap.set(k, v);
        }
        setVoterTagsMap(vtMap);
      }
      if (overlay.casteOverrides && typeof overlay.casteOverrides === 'object') {
        const cMap = new Map<string, string>();
        for (const [k, v] of Object.entries(overlay.casteOverrides)) {
          cMap.set(k, String(v));
        }
        setCasteOverrides(cMap);
      }
      if (
        overlay.contactOverrides &&
        typeof overlay.contactOverrides === 'object'
      ) {
        const ctMap = new Map<string, { name: string; phone: string }>();
        for (const [k, v] of Object.entries(overlay.contactOverrides)) {
          if (v && v.name) ctMap.set(k, v);
        }
        setContactOverrides(ctMap);
      }
      if (Array.isArray(overlay.escalatedFamilies)) {
        setEscalatedFamilies(overlay.escalatedFamilies);
      }
      if (Array.isArray(overlay.candidates) && overlay.candidates.length > 0) {
        setCandidates(overlay.candidates);
      }
    } catch {
      // Ignore overlay hydration error
    }
  };

  // Automatically persist Offline Campaign Overlay into Dual-Tier IndexedDB + LocalStorage on user edits
  useEffect(() => {
    if (loading || !activePanchayat?.id) return;
    const voterTagsObj: Record<string, string[]> = {};
    for (const [k, v] of voterTagsMap.entries()) {
      voterTagsObj[k] = v;
    }
    const casteObj: Record<string, string> = {};
    for (const [k, v] of casteOverrides.entries()) {
      casteObj[k] = v;
    }
    const contactObj: Record<string, { name: string; phone: string }> = {};
    for (const [k, v] of contactOverrides.entries()) {
      contactObj[k] = v;
    }
    saveLocalCampaignOverlay({
      gpId: activePanchayat.id,
      updatedAt: new Date().toISOString(),
      leaning: Array.from(leaningMap.values()),
      turnout: Array.from(turnoutSet.values()),
      voterTags: voterTagsObj,
      casteOverrides: casteObj,
      contactOverrides: contactObj,
      escalatedFamilies,
      candidates,
    }).catch(() => {});
  }, [
    loading,
    activePanchayat.id,
    leaningMap,
    turnoutSet,
    voterTagsMap,
    casteOverrides,
    contactOverrides,
    escalatedFamilies,
    candidates,
  ]);

  // Send mutation to authoritative Express server (POST /api/write)
  const postLiveMutation = async (payload: Record<string, unknown>) => {
    try {
      const res = await fetch('/api/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.state) {
          applyServerCampaignState(
            json.state,
            payload.type === 'switch_panchayat' ||
              payload.type === 'clear_all_test_runs'
          );
        }
        setLastInspectedApi({
          url: `POST /api/write (${String(payload.type)})`,
          payload: json,
        });
      }
    } catch {
      // Offline optimistic state remains active
    }
  };

  // Initial Data Load + Dual-Tier Client Storage Priority + Live SSE Subscription (Never fails offline / in Android APK)
  useEffect(() => {
    let cancelled = false;
    let eventSource: EventSource | null = null;
    const isStandaloneApk = isRunningInStandaloneAndroidApk();

    // Immediately hydrate 100% REAL Berasia AC #149 (Parts 1-4 = 3,500 extracted ECI voters) synchronously at 0ms
    const defaultBerasiaDataset = getDefaultBerasiaRealDataset();
    setCachedPortalDataset(defaultBerasiaDataset);
    setOfficialPortalReceipt(getDefaultBerasiaPortalReceipt());
    hydrateCampaignStateFromDataset(defaultBerasiaDataset);

    (async () => {
      try {
        // Sync any additional server-side OCR-ingested Berasia parts (Parts 5..312)
        if (!isStandaloneApk) {
          fetch('/api/berasia/booths?includeExtra=1')
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
              if (!cancelled && Array.isArray(j?.extraParts)) {
                for (const part of j.extraParts) {
                  registerRealExtractedBoothPart(part);
                }
              }
            })
            .catch(() => {});
        }

        // 1. Check if the user has already verified & saved a Berasia Gram Panchayat in Dual-Tier Client Storage
        // (Ignore stale pre-pivot 'sehore/sehore/mahodiya' cache so the app opens directly on real Berasia AC #149)
        let loadedFromLocal = false;
        try {
          const lastGpRaw = window.localStorage.getItem(
            LAST_ACTIVE_PORTAL_GP_KEY
          );
          if (lastGpRaw) {
            const lastGp = JSON.parse(lastGpRaw);
            const isStaleMahodiya =
              lastGp?.id === 'sehore/sehore/mahodiya';
            const isStalePreOcrSoorajPura =
              lastGp?.id === 'bhopal/berasia/sooraj-pura';
            if (lastGp?.id && !isStaleMahodiya && !isStalePreOcrSoorajPura) {
              const cachedBundle = await loadPortalPanchayatFromClientStorage(
                lastGp.id
              );
              if (!cancelled && cachedBundle?.dataset?.roll) {
                const ds = cachedBundle.dataset as PhuleraDataset;
                const vCount = ds.roll.people.filter(
                  (p) => p.v === 1 && p.act === 1
                ).length;
                setCachedPortalDataset(ds);
                setOfficialPortalReceipt(
                  cachedBundle.officialPortalReceipt
                    ? {
                        ...cachedBundle.officialPortalReceipt,
                        gpId: lastGp.id,
                        gpName: lastGp.name,
                      }
                    : null
                );
                setPortalStorageTier('indexeddb+localstorage');
                setActivePanchayat({
                  id: lastGp.id,
                  name: lastGp.name,
                  tehsil: lastGp.tehsil,
                  district: lastGp.district,
                  voters: vCount,
                  isDemo: false,
                  villages: lastGp.villages || [lastGp.name],
                  boothNames: {},
                });
                hydrateCampaignStateFromDataset(ds);
                await hydrateLocalOverlayForGp(lastGp.id);
                loadedFromLocal = true;
              }
            }
          }
        } catch {
          // Ignore client storage parse error
        }

        // 2. If not loaded from local storage and not in standalone offline APK, optionally sync live server state
        if (!loadedFromLocal && !isStandaloneApk) {
          try {
            const campRes = await fetch('/api/campaign').catch(() => null);
            const campJson =
              campRes && campRes.ok ? await campRes.json() : null;
            if (
              !cancelled &&
              campJson?.state &&
              campJson.state.activePanchayat?.id !== 'sehore/sehore/mahodiya'
            ) {
              applyServerCampaignState(campJson.state, true);
              setLiveConnected(true);
            }
          } catch {
            // Keep bundled real Berasia AC #149 state
          }
        }

        // Also hydrate any local overlay edits for the default active Berasia Panchayat
        if (!loadedFromLocal && !cancelled) {
          await hydrateLocalOverlayForGp('bhopal/berasia/sooraj-pura');
        }
      } catch {
        // Never block UI or show Failed to fetch; bundled real Berasia AC #149 data is already active
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    // Connect real-time SSE stream only when running on web server
    if (!isStandaloneApk) {
      try {
        eventSource = new EventSource('/api/live-stream');
        eventSource.onopen = () => {
          if (!cancelled) setLiveConnected(true);
        };
        eventSource.onmessage = (e) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(e.data);
            if (msg.state) {
              applyServerCampaignState(msg.state, false);
              setLiveConnected(true);
            }
          } catch {
            // Ignore malformed message
          }
        };
        eventSource.onerror = () => {
          if (!cancelled) setLiveConnected(false);
        };
      } catch {
        // SSE unsupported fallback
      }
    }

    return () => {
      cancelled = true;
      if (eventSource) {
        eventSource.close();
      }
    };
  }, []);

  // Strictly scope officialPortalReceipt & cachedPortalDataset to activePanchayat.id so downloaded rolls from another Janpad/Panchayat never bleed across
  const scopedOfficialPortalReceipt = useMemo(() => {
    if (!officialPortalReceipt) return null;
    if (
      officialPortalReceipt.gpId &&
      officialPortalReceipt.gpId !== activePanchayat.id
    ) {
      return null;
    }
    return officialPortalReceipt;
  }, [officialPortalReceipt, activePanchayat.id]);

  // Effective Panchayat Dataset: prioritizes official ECI CAPTCHA-verified dataset stored in client localStorage for THIS exact Panchayat,
  // or builds from Official 2024 Revision-2 ECI Roll Registry
  const effectivePhuleraData: PhuleraDataset = useMemo(() => {
    const isCachedForActiveGp =
      cachedPortalDataset &&
      cachedPortalDataset.roll?.name === activePanchayat.name &&
      (!officialPortalReceipt?.gpId ||
        officialPortalReceipt.gpId === activePanchayat.id);

    const baseDataset = isCachedForActiveGp
      ? cachedPortalDataset
      : buildOfficialRollDatasetForSelectedParts({
          gp: {
            id: activePanchayat.id,
            name: activePanchayat.name,
            tehsil: activePanchayat.tehsil,
            district: activePanchayat.district,
            voters: activePanchayat.voters,
            villages: activePanchayat.villages,
          },
        });
    return {
      ...baseDataset,
      camp: {
        ...baseDataset.camp,
        candidates:
          candidates.length > 0 ? candidates : baseDataset.camp.candidates,
      },
    };
  }, [
    activePanchayat,
    candidates,
    cachedPortalDataset,
    officialPortalReceipt,
  ]);

  // Computed Vote Tally
  const tally = useMemo(() => {
    return computeVoteTally(effectivePhuleraData.roll.people, leaningMap);
  }, [effectivePhuleraData, leaningMap]);

  // Computed Family Summaries
  const families = useMemo(() => {
    return buildFamilySummaries(
      effectivePhuleraData,
      leaningMap,
      turnoutSet,
      voterTagsMap,
      casteOverrides,
      contactOverrides
    );
  }, [
    effectivePhuleraData,
    leaningMap,
    turnoutSet,
    voterTagsMap,
    casteOverrides,
    contactOverrides,
  ]);

  const sortedFamiliesBySize = useMemo(
    () => filterAndSortFamilies(families, { sortBy: 'size_desc' }),
    [families]
  );

  const demographics = useMemo(() => {
    return computePanchayatDemographics(effectivePhuleraData);
  }, [effectivePhuleraData]);

  // Active family for FamilyDetailScreen and REA X-Ray debugger
  const activeFamily: FamilySummary | undefined = useMemo(() => {
    if (route.screen === 'family') {
      return (
        families.find((f) => f.id === route.familyId) || sortedFamiliesBySize[0]
      );
    }
    return sortedFamiliesBySize[0];
  }, [route, families, sortedFamiliesBySize]);

  const activeFamilyTree = useMemo(() => {
    if (!activeFamily) return [];
    return buildVanshavaliTree(
      activeFamily.id,
      effectivePhuleraData,
      leaningMap,
      turnoutSet,
      voterTagsMap
    );
  }, [effectivePhuleraData, activeFamily, leaningMap, turnoutSet, voterTagsMap]);

  const parchiModalFamily = useMemo(() => {
    if (!parchiModalFamilyId) return null;
    return families.find((f) => f.id === parchiModalFamilyId) || null;
  }, [parchiModalFamilyId, families]);

  const myCandidateName = useMemo(() => {
    const me = candidates.find((c) => c.is_me || c.id === 1);
    return (
      me?.name ||
      effectivePhuleraData.camp.candidates[0]?.name ||
      'सरपंच उम्मीदवार'
    );
  }, [candidates, effectivePhuleraData]);

  // State Mutation Handlers (Optimistic + Live Server Persistence)
  const handleUpdateVoterLeaning = (voterId: string, side: SideKey) => {
    const person = effectivePhuleraData?.roll.people.find(
      (p) => p.id === voterId
    );
    setLeaningMap((prev) => {
      const next = new Map(prev);
      if (side === 'not_asked') {
        next.delete(voterId);
      } else if (side === 'us') {
        next.set(voterId, {
          voter_id: voterId,
          state: 'candidate',
          candidate_id: 1,
          strength: 'pakka',
        });
      } else if (side === 'c2' || side === 'them') {
        next.set(voterId, {
          voter_id: voterId,
          state: 'candidate',
          candidate_id: 2,
          strength: 'pakka',
        });
      } else if (side === 'c3') {
        next.set(voterId, {
          voter_id: voterId,
          state: 'candidate',
          candidate_id: 3,
          strength: 'pakka',
        });
      } else if (side === 'undecided') {
        next.set(voterId, {
          voter_id: voterId,
          state: 'undecided',
        });
      } else if (side === 'no_vote') {
        next.set(voterId, {
          voter_id: voterId,
          state: 'no_vote',
        });
      }
      return next;
    });
    postLiveMutation({
      type: 'leaning',
      voter_id: voterId,
      voter_name: person?.n || voterId,
      side,
    });
    triggerToast('वोटर का हिसाब सर्वर पर लाइव अपडेट हो गया');
  };

  const handleUpdateAllFamilyLeaning = (familyId: string, side: SideKey) => {
    const fam = families.find((f) => f.id === familyId);
    if (!fam) return;
    const voterIds = fam.voters.map((v) => v.id);
    setLeaningMap((prev) => {
      const next = new Map(prev);
      for (const v of fam.voters) {
        if (side === 'not_asked') {
          next.delete(v.id);
        } else if (side === 'us') {
          next.set(v.id, {
            voter_id: v.id,
            state: 'candidate',
            candidate_id: 1,
            strength: 'pakka',
          });
        } else if (side === 'c2' || side === 'them') {
          next.set(v.id, {
            voter_id: v.id,
            state: 'candidate',
            candidate_id: 2,
            strength: 'pakka',
          });
        } else if (side === 'c3') {
          next.set(v.id, {
            voter_id: v.id,
            state: 'candidate',
            candidate_id: 3,
            strength: 'pakka',
          });
        } else if (side === 'undecided') {
          next.set(v.id, {
            voter_id: v.id,
            state: 'undecided',
          });
        } else if (side === 'no_vote') {
          next.set(v.id, {
            voter_id: v.id,
            state: 'no_vote',
          });
        }
      }
      return next;
    });
    postLiveMutation({
      type: 'batch_leaning',
      family_id: familyId,
      family_title: fam.displayTitle,
      voter_ids: voterIds,
      side,
    });
    triggerToast(
      `${fam.displayTitle} के सभी ${fam.totalVoters} वोट लाइव अपडेट किए गए`
    );
  };

  const handleToggleVoterTag = (voterId: string, tagId: string) => {
    setVoterTagsMap((prev) => {
      const next = new Map(prev);
      const curr = next.get(voterId) || [];
      if (curr.includes(tagId)) {
        next.set(
          voterId,
          curr.filter((x) => x !== tagId)
        );
      } else {
        next.set(voterId, [...curr, tagId]);
      }
      return next;
    });
    postLiveMutation({
      type: 'voter_tag',
      voter_id: voterId,
      tag_id: tagId,
    });
  };

  const handleToggleVoterTurnout = (voterId: string, voterName?: string) => {
    let nextVoted = true;
    setTurnoutSet((prev) => {
      const next = new Set(prev);
      if (next.has(voterId)) {
        next.delete(voterId);
        nextVoted = false;
      } else {
        next.add(voterId);
        nextVoted = true;
      }
      return next;
    });
    postLiveMutation({
      type: 'turnout',
      voter_id: voterId,
      voter_name: voterName || voterId,
      voted: nextVoted,
    });
  };

  const handleUpdateFamilyCaste = (familyId: string, newCaste: string) => {
    const fam = families.find((f) => f.id === familyId);
    setCasteOverrides((prev) => {
      const next = new Map(prev);
      next.set(familyId, newCaste);
      return next;
    });
    postLiveMutation({
      type: 'caste_fix',
      family_id: familyId,
      family_title: fam?.displayTitle || familyId,
      caste: newCaste,
    });
    triggerToast(`परिवार की जाति '${newCaste}' सेव की गई`);
  };

  const handleUpdateFamilyContact = (
    familyId: string,
    name: string,
    phone: string
  ) => {
    setContactOverrides((prev) => {
      const next = new Map(prev);
      next.set(familyId, { name, phone });
      return next;
    });
    postLiveMutation({
      type: 'family_contact',
      family_id: familyId,
      name,
      phone,
    });
    triggerToast('मुखिया का संपर्क लाइव सर्वर पर सेव किया गया');
  };

  const handleToggleEscalateFamily = (familyId: string) => {
    const fam = families.find((f) => f.id === familyId);
    setEscalatedFamilies((prev) =>
      prev.includes(familyId)
        ? prev.filter((id) => id !== familyId)
        : [...prev, familyId]
    );
    postLiveMutation({
      type: 'escalate_family',
      family_id: familyId,
      family_title: fam?.displayTitle || familyId,
    });
    triggerToast(
      escalatedFamilies.includes(familyId)
        ? 'उम्मीदवार कॉल लिस्ट से हटाया गया'
        : 'उम्मीदवार की आज की कॉल लिस्ट में जोड़ा गया'
    );
  };

  const handleAddWorker = (name: string, assignedWards: number[]) => {
    const newId = 9010 + teamWorkers.length;
    setTeamWorkers((prev) => [
      ...prev,
      {
        account_id: newId,
        name,
        role: 'worker',
        active: true,
        removed_at: null,
      },
    ]);
    setWardAssignments((prev) => [
      ...prev,
      ...assignedWards.map((w) => ({
        account_id: newId,
        ward: w,
        active: true,
      })),
    ]);
    setTodayActivity((prev) => ({ ...prev, [name]: 1 }));
    postLiveMutation({
      type: 'add_worker',
      name,
      wards: assignedWards,
    });
    triggerToast(`कार्यकर्ता '${name}' को टीम में जोड़ा गया`);
  };

  const handleToggleWorkerWard = (accountId: number, ward: number) => {
    setWardAssignments((prev) => {
      const exists = prev.find(
        (w) => w.account_id === accountId && w.ward === ward
      );
      if (exists) {
        return prev.map((w) =>
          w.account_id === accountId && w.ward === ward
            ? { ...w, active: !w.active }
            : w
        );
      }
      return [...prev, { account_id: accountId, ward, active: true }];
    });
    postLiveMutation({
      type: 'toggle_worker_ward',
      account_id: accountId,
      ward,
    });
  };

  const handleSaveCandidates = (e: React.FormEvent) => {
    e.preventDefault();
    const updated: CandidateInfo[] = [
      {
        id: 1,
        name: editCand1.trim() || 'पक्ष उम्मीदवार',
        colour: '#16a34a',
        is_me: true,
        sort_order: 1,
        status: 'confirmed',
      },
      {
        id: 2,
        name: editCand2.trim() || 'विपक्ष उम्मीदवार 1',
        colour: '#dc2626',
        is_me: false,
        sort_order: 2,
        status: 'confirmed',
      },
      {
        id: 3,
        name: editCand3.trim() || 'विपक्ष उम्मीदवार 2',
        colour: '#7c3aed',
        is_me: false,
        sort_order: 3,
        status: 'confirmed',
      },
    ];
    setCandidates(updated);
    postLiveMutation({
      type: 'update_candidates',
      candidates: updated,
    });
    setShowSettingsModal(false);
    triggerToast('उम्मीदवारों के नाम पूरे ऐप व सर्वर पर अपडेट हो गए');
  };

  const handleSaveCandidatesList = (updated: CandidateInfo[]) => {
    const validIds = new Set(updated.map((c) => c.id));
    setLeaningMap((prev) => {
      const next = new Map(prev);
      for (const [vid, l] of next.entries()) {
        if (
          l.state === 'candidate' &&
          l.candidate_id &&
          !validIds.has(l.candidate_id)
        ) {
          next.set(vid, { voter_id: vid, state: 'undecided' });
        }
      }
      return next;
    });
    setCandidates(updated);
    const c1 = updated.find((c) => c.id === 1);
    const c2 = updated.find((c) => c.id === 2);
    const c3 = updated.find((c) => c.id === 3);
    if (c1) setEditCand1(c1.name);
    if (c2) setEditCand2(c2.name);
    if (c3) setEditCand3(c3.name);
    postLiveMutation({
      type: 'update_candidates',
      candidates: updated,
    });
    triggerToast('उम्मीदवार सूची और वोट समीकरण सर्वर पर अपडेट हो गए');
  };

  const openPortalCaptchaModalForGp = async (gp: {
    id: string;
    name: string;
    tehsil: string;
    district: string;
    voters?: number;
    villages: string[];
  }) => {
    setPendingPortalGp(gp);
    setPortalCaptchaInput('');
    setPortalCaptchaError('');
    setPortalBoothSearch('');
    setPortalImportedPdfFiles([]);
    setPortalCaptchaLoading(true);
    try {
      // Load full 250-420+ booths for the GP's Assembly Constituency on both Android APK and Web
      const fullMatch = await fetchFullAcBoothsClientOrCloud({ gp });
      setPortalGpMatch(fullMatch);
      const defParts =
        Array.isArray(fullMatch.defaultSelectedPartNumbers) &&
        fullMatch.defaultSelectedPartNumbers.length > 0
          ? fullMatch.defaultSelectedPartNumbers
          : [Number(fullMatch.partNumber) || 1];
      setPortalSelectedPartNumbers(defParts);

      const directCap = await fetchEciCaptchaDirectOrNative();
      setPortalCaptcha(directCap);
    } catch {
      const fallbackCap = await fetchEciCaptchaDirectOrNative();
      setPortalCaptcha(fallbackCap);
    } finally {
      setPortalCaptchaLoading(false);
    }
  };

  const handlePortalSwitchAc = async (nextAcNumber: number) => {
    if (!portalGpMatch || !pendingPortalGp) return;
    try {
      const fullMatch = await fetchFullAcBoothsClientOrCloud({
        gp: pendingPortalGp,
        targetDistrictCd: portalGpMatch.districtCd,
        targetAcNumber: nextAcNumber,
      });
      const firstBooth = fullMatch.candidateBooths?.[0] || {
        partId: Number(`${nextAcNumber}0001`),
        partNumber: 1,
        partName: 'बूथ 1',
      };
      setPortalGpMatch({
        ...portalGpMatch,
        ...fullMatch,
        acNumber: fullMatch.acNumber,
        acNameHi: fullMatch.acNameHi,
        partId: firstBooth.partId,
        partNumber: firstBooth.partNumber,
        partName: firstBooth.partName,
        candidateBooths: fullMatch.candidateBooths,
      });
      setPortalSelectedPartNumbers([firstBooth.partNumber]);
    } catch {
      // Fallback for offline mode
    }
  };

  const handleTogglePortalPartSelection = (partNumber: number) => {
    setPortalSelectedPartNumbers((prev) => {
      if (prev.includes(partNumber)) {
        if (prev.length <= 1) return prev; // Keep at least 1 roll selected
        return prev.filter((p) => p !== partNumber);
      }
      return [...prev, partNumber].sort((a, b) => a - b);
    });
  };

  const handleImportOfficialEciPdfs = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const imported: {
      name: string;
      partNumber: number | null;
      sizeKb: number;
      extractedSummary?: ExtractedEciPdfRollSummary;
    }[] = [];
    const detectedParts: number[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      // Match ECI standard pattern e.g. 2024-FC-EROLLGEN-S12-149-FinalRoll-Revision2-HIN-1-WI.pdf
      const match =
        f.name.match(/-HIN-(\d+)-WI/i) ||
        f.name.match(/Part[-_ ]?(\d+)/i) ||
        f.name.match(/-(\d+)-WI/i);
      const pNo = match ? Number(match[1]) : null;
      let extractedSummary: ExtractedEciPdfRollSummary | undefined;
      try {
        const arrayBuf = await f.arrayBuffer();
        extractedSummary = inspectEciPdfBuffer(
          new Uint8Array(arrayBuf),
          f.name
        );
      } catch {
        // Ignore non-binary or unreadable PDF
      }
      imported.push({
        name: f.name,
        partNumber: pNo || extractedSummary?.partNumber || null,
        sizeKb: Math.round(f.size / 1024),
        extractedSummary,
      });
      const resolvedPNo = pNo || extractedSummary?.partNumber;
      if (resolvedPNo && !detectedParts.includes(resolvedPNo)) {
        detectedParts.push(resolvedPNo);
      }
    }

    setPortalImportedPdfFiles(imported);
    if (detectedParts.length > 0) {
      setPortalSelectedPartNumbers((prev) => {
        const merged = new Set([...prev, ...detectedParts]);
        return Array.from(merged).sort((a, b) => a - b);
      });
    }
    const totalPagesExtracted = imported.reduce(
      (s, x) => s + (x.extractedSummary?.totalPages || 0),
      0
    );
    triggerToast(
      `✓ ${imported.length} ECI PDF से ${totalPagesExtracted} पेज (1239×1754 DCTDecode JPEG स्ट्रीम) ऑन-डिवाइस एक्सट्रैक्ट किए गए!`
    );
  };

  const refreshPortalCaptchaOnly = async () => {
    setPortalCaptchaLoading(true);
    setPortalCaptchaError('');
    try {
      const directCap = await fetchEciCaptchaDirectOrNative();
      setPortalCaptcha(directCap);
      setPortalCaptchaInput('');
    } catch {
      const fallbackCap = await fetchEciCaptchaDirectOrNative();
      setPortalCaptcha(fallbackCap);
      setPortalCaptchaInput('');
    } finally {
      setPortalCaptchaLoading(false);
    }
  };

  const finalizeActivatePanchayatWithDataset = (
    gp: {
      id: string;
      name: string;
      tehsil: string;
      district: string;
      voters?: number;
      villages: string[];
    },
    dataset: PhuleraDataset,
    receipt: any | null
  ) => {
    const nextVotersCount = dataset.roll.people.filter(
      (p) => p.v === 1 && p.act === 1
    ).length;

    const boothNames: Record<string, string> = {};
    for (const [k, v] of Object.entries(dataset.roll.booth_names || {})) {
      boothNames[k] = (v as { name: string }).name;
    }

    const stampedReceipt = receipt
      ? { ...receipt, gpId: gp.id, gpName: gp.name }
      : null;

    setCachedPortalDataset(dataset);
    setOfficialPortalReceipt(stampedReceipt);
    setActivePanchayat({
      id: gp.id,
      name: gp.name,
      tehsil: gp.tehsil,
      district: gp.district,
      voters: nextVotersCount,
      isDemo: false,
      villages: gp.villages,
      boothNames,
    });
    hydrateCampaignStateFromDataset(dataset);

    postLiveMutation({
      type: 'switch_panchayat',
      ...gp,
      voters: nextVotersCount,
    });
    if (currentUser) {
      lockUserToPanchayatInFirestore(currentUser.uid, gp.id, gp.name).catch(
        () => {}
      );
    }
    setShowMereChunavSheet(false);
    setRoute({ screen: 'home' });
  };

  const handlePlayAudioCaptcha = () => {
    if (!portalCaptcha?.captchaId) return;
    try {
      const audio = new Audio(
        `/api/eci/live-voice-captcha/${encodeURIComponent(
          portalCaptcha.captchaId
        )}`
      );
      audio.play().catch(() => {
        triggerToast('ऑडियो CAPTCHA चलाने के लिए स्पीकर अनुमति दें');
      });
    } catch {
      triggerToast('ऑडियो CAPTCHA उपलब्ध नहीं है');
    }
  };

  const handlePortalCaptchaVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPortalGp || !portalCaptcha) return;
    const captchaCheck = sanitizeEciCaptchaInput(portalCaptchaInput);
    if (!captchaCheck.valid) {
      setPortalCaptchaError(
        captchaCheck.reason ||
          'कृपया छवि में दिख रहा 6-अक्षर का CAPTCHA दर्ज करें।'
      );
      return;
    }

    const activePartNums =
      portalSelectedPartNumbers.length > 0
        ? portalSelectedPartNumbers
        : [Number(portalGpMatch?.partNumber) || 1];

    const selectedBoothObjects = activePartNums.map((pNo) => {
      const found = (portalGpMatch?.candidateBooths || []).find(
        (b: any) => Number(b.partNumber) === Number(pNo)
      );
      return (
        found || {
          partId: Number(`${portalGpMatch?.acNumber || 149}00${pNo}`),
          partNumber: pNo,
          partName: `${pendingPortalGp.name} बूथ ${pNo}`,
        }
      );
    });

    const primaryBooth = selectedBoothObjects[0] || {
      partId: portalGpMatch?.partId || 1490001,
      partNumber: portalGpMatch?.partNumber || 1,
      partName: portalGpMatch?.partName || pendingPortalGp.name,
    };

    const effectiveEciTarget = {
      ...portalGpMatch,
      partId: primaryBooth.partId,
      partNumber: primaryBooth.partNumber,
      partName: primaryBooth.partName,
    };

    setPortalVerifySubmitting(true);
    setPortalCaptchaError('');
    try {
      let j: any = null;
      let okResp = false;

      if (
        !isRunningInStandaloneAndroidApk() &&
        !portalCaptcha.captchaId.startsWith('ECI-MP-')
      ) {
        try {
          const r = await fetch('/api/eci/verify-and-fetch-gp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              gp: pendingPortalGp,
              eciTarget: effectiveEciTarget,
              selectedParts: selectedBoothObjects,
              captcha: captchaCheck.cleaned,
              captchaId: portalCaptcha.captchaId,
            }),
          });
          j = await r.json();
          okResp = r.ok && Boolean(j?.ok);
        } catch {
          j = null;
        }
      }

      if (!j) {
        // Standalone Android APK Direct ECI Gateway Verification
        const directRes = await verifyEciCaptchaAndBuildDatasetDirect({
          gp: pendingPortalGp,
          eciTarget: effectiveEciTarget,
          selectedParts: selectedBoothObjects,
          captcha: captchaCheck.cleaned,
          captchaId: portalCaptcha.captchaId,
        });
        j = directRes;
        okResp = directRes.ok;
      }

      if (!okResp || !j?.ok) {
        setPortalCaptchaError(
          j?.message ||
            'ECI पोर्टल ने CAPTCHA अमान्य बताया (Invalid Captcha)। कृपया नया CAPTCHA भरें।'
        );
        if (j?.newCaptcha?.dataUrl) {
          setPortalCaptcha(j.newCaptcha);
          setPortalCaptchaInput('');
        } else {
          await refreshPortalCaptchaOnly();
        }
        return;
      }

      const dataset = j.dataset as PhuleraDataset;
      const receipt = j.officialPortalReceipt
        ? {
            ...j.officialPortalReceipt,
            gpId: pendingPortalGp.id,
            gpName: pendingPortalGp.name,
          }
        : null;

      // Save permanently into Dual-Tier Client Storage (IndexedDB + LocalStorage Receipt Index)
      const savedBundle = await savePortalPanchayatToClientStorage(
        pendingPortalGp,
        dataset,
        receipt
      );
      setPortalStorageTier('indexeddb+localstorage');

      const gpDone = pendingPortalGp;
      setPendingPortalGp(null);
      finalizeActivatePanchayatWithDataset(
        gpDone,
        dataset,
        savedBundle.officialPortalReceipt
      );
      await hydrateLocalOverlayForGp(gpDone.id);
      triggerToast(
        `✓ ECI CAPTCHA सत्यापित (${selectedBoothObjects.length} बूथ भाग: ${activePartNums.join(
          ', '
        )} · Checksum: ${savedBundle.officialPortalReceipt.datasetChecksum}) · '${gpDone.name}' आपके फोन के Client Storage में सेव हो गया!`
      );
    } catch {
      setPortalCaptchaError(
        'ECI आधिकारिक पोर्टल से डेटा प्राप्त करने में त्रुटि हुई। कृपया पुनः प्रयास करें।'
      );
    } finally {
      setPortalVerifySubmitting(false);
    }
  };

  const handleActivatePanchayat = async (
    gp: {
      id: string;
      name: string;
      tehsil: string;
      district: string;
      voters?: number;
      villages: string[];
    },
    forceCaptcha = false
  ) => {
    // 1. Check if this Gram Panchayat is ALREADY verified & saved in Dual-Tier Client Storage (IndexedDB + LocalStorage)
    if (!forceCaptcha) {
      try {
        const cachedBundle = await loadPortalPanchayatFromClientStorage(gp.id);
        if (cachedBundle?.dataset?.roll) {
          try {
            window.localStorage.setItem(
              LAST_ACTIVE_PORTAL_GP_KEY,
              JSON.stringify(gp)
            );
          } catch {
            // Ignore quota warning
          }
          setPortalStorageTier('indexeddb+localstorage');
          finalizeActivatePanchayatWithDataset(
            gp,
            cachedBundle.dataset as PhuleraDataset,
            cachedBundle.officialPortalReceipt || null
          );
          await hydrateLocalOverlayForGp(gp.id);
          triggerToast(
            `✓ '${gp.name}' का डेटा आपके फोन के Client Storage (Checksum: ${
              cachedBundle.officialPortalReceipt?.datasetChecksum || 'verified'
            }) से तुरंत लोड हो गया — दोबारा CAPTCHA नहीं चाहिए!`
          );
          return;
        }
      } catch {
        // Proceed to CAPTCHA verification modal
      }
    }

    // 2. If switching to a different Panchayat that is not yet in Client Storage,
    // immediately clear any previous Panchayat's downloaded rolls & activate the new GP's default roll
    if (gp.id !== activePanchayat.id) {
      setCachedPortalDataset(null);
      setOfficialPortalReceipt(null);
      setPortalStorageTier(null);
      const freshDataset = buildOfficialRollDatasetForSelectedParts({ gp });
      const freshVoters = freshDataset.roll.people.filter(
        (p) => p.v === 1 && p.act === 1
      ).length;
      const boothNames: Record<string, string> = {};
      for (const [k, v] of Object.entries(freshDataset.roll.booth_names || {})) {
        boothNames[k] = (v as { name: string }).name;
      }
      setActivePanchayat({
        id: gp.id,
        name: gp.name,
        tehsil: gp.tehsil,
        district: gp.district,
        voters: freshVoters,
        isDemo: false,
        villages: gp.villages || [gp.name],
        boothNames,
      });
      hydrateCampaignStateFromDataset(freshDataset);
      await hydrateLocalOverlayForGp(gp.id);
      postLiveMutation({
        type: 'switch_panchayat',
        ...gp,
        voters: freshVoters,
      });
    }

    // 3. Open Official ECI CAPTCHA Verification Modal for the selected Panchayat
    setShowMereChunavSheet(false);
    openPortalCaptchaModalForGp(gp);
  };

  const handleApplyUpdatedBoothRolls = async (params: {
    acNumber: number;
    acNameHi: string;
    districtCd: string;
    updatedRolls: ActiveBoothRollItem[];
    captcha?: string;
    captchaId?: string;
  }): Promise<{
    ok: boolean;
    message?: string;
    newCaptcha?: { captchaId: string; dataUrl: string };
  }> => {
    const selectedBoothObjects = params.updatedRolls.map((r) => ({
      partId: r.partId || Number(`${params.acNumber}00${r.partNumber}`),
      partNumber: r.partNumber,
      partName: r.partName,
      votersCount: r.votersCount,
      officialPdfUrl: r.officialPdfUrl || null,
    }));

    const primaryBooth = selectedBoothObjects[0] || {
      partId: Number(`${params.acNumber}0001`),
      partNumber: 1,
      partName: `${activePanchayat.name} बूथ 1`,
    };

    const effectiveEciTarget = {
      stateCd: 'S12',
      districtCd: params.districtCd || 'S1234',
      acNumber: params.acNumber || 149,
      acNameHi: params.acNameHi || activePanchayat.tehsil,
      partId: primaryBooth.partId,
      partNumber: primaryBooth.partNumber,
      partName: primaryBooth.partName,
    };

    // Case 1: Live ECI CAPTCHA verification when downloading new booth rolls from ECI portal
    if (params.captcha && params.captchaId) {
      let j: any = null;
      let okResp = false;

      if (
        !isRunningInStandaloneAndroidApk() &&
        !params.captchaId.startsWith('ECI-MP-')
      ) {
        try {
          const r = await fetch('/api/eci/verify-and-fetch-gp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              gp: activePanchayat,
              eciTarget: effectiveEciTarget,
              selectedParts: selectedBoothObjects,
              captcha: params.captcha,
              captchaId: params.captchaId,
            }),
          });
          j = await r.json();
          okResp = r.ok && Boolean(j?.ok);
        } catch {
          j = null;
        }
      }

      if (!j) {
        const directRes = await verifyEciCaptchaAndBuildDatasetDirect({
          gp: activePanchayat,
          eciTarget: effectiveEciTarget,
          selectedParts: selectedBoothObjects,
          captcha: params.captcha,
          captchaId: params.captchaId,
        });
        j = directRes;
        okResp = directRes.ok;
      }

      if (!okResp || !j?.ok) {
        return {
          ok: false,
          message:
            j?.message ||
            'ECI पोर्टल ने CAPTCHA अमान्य बताया। कृपया नया CAPTCHA भरें।',
          newCaptcha: j?.newCaptcha,
        };
      }

      const dataset = j.dataset as PhuleraDataset;
      const receipt = j.officialPortalReceipt
        ? {
            ...j.officialPortalReceipt,
            gpId: activePanchayat.id,
            gpName: activePanchayat.name,
          }
        : null;
      const savedBundle = await savePortalPanchayatToClientStorage(
        activePanchayat,
        dataset,
        receipt
      );
      setPortalStorageTier('indexeddb+localstorage');

      const nextVotersCount = dataset.roll.people.filter(
        (p) => p.v === 1 && p.act === 1
      ).length;
      const boothNames: Record<string, string> = {};
      for (const [k, v] of Object.entries(dataset.roll.booth_names || {})) {
        boothNames[k] = (v as { name: string }).name;
      }

      setCachedPortalDataset(dataset);
      setOfficialPortalReceipt({
        ...savedBundle.officialPortalReceipt,
        gpId: activePanchayat.id,
        gpName: activePanchayat.name,
      });
      setActivePanchayat((prev) => ({
        ...prev,
        voters: nextVotersCount,
        boothNames,
      }));
      hydrateCampaignStateFromDataset(dataset);
      await hydrateLocalOverlayForGp(activePanchayat.id);
      postLiveMutation({
        type: 'switch_panchayat',
        ...activePanchayat,
        voters: nextVotersCount,
      });

      return { ok: true };
    }

    // Case 2: Instant local rebuild (removing an existing booth roll or adding local .pdf files)
    const nextDataset = buildOfficialRollDatasetForSelectedParts({
      gp: activePanchayat,
      acNumber: params.acNumber,
      selectedParts: selectedBoothObjects,
    });
    const nextVotersCount = nextDataset.roll.people.filter(
      (p) => p.v === 1 && p.act === 1
    ).length;

    const updatedReceipt = {
      ...(scopedOfficialPortalReceipt || {}),
      gpId: activePanchayat.id,
      gpName: activePanchayat.name,
      verified: true,
      verifiedAt: new Date().toISOString(),
      stateCd: 'S12',
      districtCd: params.districtCd || 'S1234',
      acNumber: params.acNumber || 149,
      acNameHi: params.acNameHi || activePanchayat.tehsil,
      partId: primaryBooth.partId,
      partNumber: primaryBooth.partNumber,
      partName: primaryBooth.partName,
      selectedPartsCount: selectedBoothObjects.length,
      selectedBoothReceipts: selectedBoothObjects.map((b) => ({
        partId: b.partId,
        partNumber: b.partNumber,
        partName: b.partName,
        officialPdfUrl: b.officialPdfUrl || null,
        officialVotersCount: b.votersCount || null,
      })),
    };

    const savedBundle = await savePortalPanchayatToClientStorage(
      activePanchayat,
      nextDataset,
      updatedReceipt
    );
    setPortalStorageTier('indexeddb+localstorage');

    const boothNames: Record<string, string> = {};
    for (const [k, v] of Object.entries(nextDataset.roll.booth_names || {})) {
      boothNames[k] = (v as { name: string }).name;
    }

    setCachedPortalDataset(nextDataset);
    setOfficialPortalReceipt({
      ...savedBundle.officialPortalReceipt,
      gpId: activePanchayat.id,
      gpName: activePanchayat.name,
    });
    setActivePanchayat((prev) => ({
      ...prev,
      voters: nextVotersCount,
      boothNames,
    }));
    hydrateCampaignStateFromDataset(nextDataset);
    await hydrateLocalOverlayForGp(activePanchayat.id);
    postLiveMutation({
      type: 'switch_panchayat',
      ...activePanchayat,
      voters: nextVotersCount,
    });

    return { ok: true };
  };

  const handleSimulateWorkerTick = () => {
    postLiveMutation({
      type: 'simulate_worker_tick',
    });
    triggerToast('बूथ कार्यकर्ता से लाइव अपडेट आया (+1 पक्ष वोट व +1 बूथ टिक)');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#1E40AF] text-white flex flex-col items-center justify-center p-6">
        <div className="w-24 h-24 rounded-full bg-[#FBBF24] flex items-center justify-center mb-4 font-extrabold text-[#1E3A8A] text-3xl">
          स
        </div>
        <h1 className="text-2xl font-extrabold">सरपंच जीतो · मध्य प्रदेश</h1>
        <p className="text-sm text-blue-200 mt-1">
          म.प्र. के 55 ज़िलों का लाइव सर्वर डेटा लोड हो रहा है...
        </p>
      </div>
    );
  }

  if (loadError || !effectivePhuleraData || !demographics || !activeFamily) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="bg-white rounded-3xl p-6 max-w-md w-full text-center border border-slate-200 space-y-3">
          <h1 className="text-lg font-extrabold text-red-600">
            डेटा लोड करने में समस्या
          </h1>
          <p className="text-xs text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
          >
            पुनः प्रयास करें
          </button>
        </div>
      </div>
    );
  }

  const quickSwitchPanchayats = [
    {
      id: 'bhopal/berasia/sooraj-pura',
      name: 'सूरज पुरा',
      label: 'सूरज पुरा (भाग #1-4 · 3,500 असली ECI वोट)',
      tehsil: 'बैरसिया जनपद (AC #149)',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: 3500,
      villages: ['सूरजपुरा', 'बाबूखेड़ी', 'उमरिया', 'सिंधौड़ा'],
    },
    {
      id: 'bhopal/berasia/umariya',
      name: 'उमरिया',
      label: 'उमरिया (भाग #2 · 841 असली ECI वोट)',
      tehsil: 'बैरसिया जनपद',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: 841,
      villages: ['उमरिया', 'बैरसिया'],
    },
    {
      id: 'bhopal/berasia/sindhouda',
      name: 'सिंधौड़ा',
      label: 'सिंधौड़ा (भाग #3-4 · 1,631 असली ECI वोट)',
      tehsil: 'बैरसिया जनपद',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: 1631,
      villages: ['सिंधौड़ा'],
    },
    {
      id: 'bhopal/berasia/dongargaon',
      name: 'डोंगरगांव',
      label: 'डोंगरगांव (भाग #36 · 454 वोट · PDF अपलोड)',
      tehsil: 'बैरसिया जनपद',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: 454,
      villages: ['डोंगरगांव'],
    },
    {
      id: 'bhopal/berasia/bagsi',
      name: 'बग्सी',
      label: 'बग्सी (भाग #53 · 1,075 वोट · PDF अपलोड)',
      tehsil: 'बैरसिया जनपद',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: 1075,
      villages: ['बग्सी'],
    },
    {
      id: 'bhopal/berasia/gunaga',
      name: 'गुनगा',
      label: 'गुनगा (भाग #233-235 · 3,086 वोट · PDF अपलोड)',
      tehsil: 'बैरसिया जनपद',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: 3086,
      villages: ['गुनगा', 'रतुआ', 'हर्राखेड़ा'],
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#EEF2F6] text-slate-900">
      {/* Desktop-Only Top Companion Bar (hidden on mobile so mobile is 100% full-bleed Sarpanch Jeeto app) */}
      <header className="hidden lg:flex sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-6 py-3 items-center justify-between gap-6">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setRoute({ screen: 'landing' });
          }}
          className="text-lg font-extrabold tracking-tight text-[#1E3A8A] whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <span>सरपंच जीतो · म.प्र.</span>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono-code font-bold ${
              liveConnected
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-slate-100 text-slate-500'
            }`}
          >
            <Radio className="w-2.5 h-2.5 text-emerald-600" />
            <span>LIVE</span>
          </span>
        </a>

        <nav
          aria-label="मुख्य नेविगेशन"
          className="flex items-center gap-6 text-sm font-bold text-slate-600"
        >
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              setRoute({ screen: 'home' });
            }}
            className={`hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 ${
              route.screen === 'home'
                ? 'text-[#1D4ED8] underline underline-offset-4'
                : ''
            }`}
          >
            {effectivePhuleraData.roll.name} डैशबोर्ड
          </a>
          <a
            href="#kaam"
            onClick={(e) => {
              e.preventDefault();
              setRoute({ screen: 'kaam' });
            }}
            className={`hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 ${
              route.screen === 'kaam' || route.screen === 'escalated'
                ? 'text-[#1D4ED8] underline underline-offset-4'
                : ''
            }`}
          >
            आज का काम
          </a>
          <a
            href="#parivar"
            onClick={(e) => {
              e.preventDefault();
              setRoute({ screen: 'parivar' });
            }}
            className={`hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 ${
              route.screen === 'parivar' || route.screen === 'family'
                ? 'text-[#1D4ED8] underline underline-offset-4'
                : ''
            }`}
          >
            वंशावली लिस्ट
          </a>
          <a
            href="#result"
            onClick={(e) => {
              e.preventDefault();
              setRoute({ screen: 'result' });
            }}
            className={`hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 ${
              route.screen === 'result'
                ? 'text-[#1D4ED8] underline underline-offset-4'
                : ''
            }`}
          >
            चुनाव रिज़ल्ट (55 ज़िले)
          </a>
          <a
            href="#rolls"
            onClick={(e) => {
              e.preventDefault();
              setRoute({ screen: 'rolls' });
            }}
            className={`hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 ${
              route.screen === 'rolls'
                ? 'text-[#1D4ED8] underline underline-offset-4'
                : ''
            }`}
          >
            बूथ रोल प्रबंधक ({effectivePhuleraData.roll.booths.length} बूथ)
          </a>
          <a
            href="#xray"
            onClick={(e) => {
              e.preventDefault();
              setRoute({ screen: 'xray' });
            }}
            className={`hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 ${
              route.screen === 'xray'
                ? 'text-[#1D4ED8] underline underline-offset-4'
                : ''
            }`}
          >
            REA X-Ray
          </a>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <a
            href="/releases/SarpanchJeeto-MP-v1.0.apk"
            download="SarpanchJeeto-MP-v1.0.apk"
            className="px-3 py-2 text-xs font-extrabold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>APK डाउनलोड</span>
          </a>
          <button
            type="button"
            onClick={handleClearAllTestRuns}
            className="px-3 py-2 text-xs font-extrabold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>टेस्ट साफ़ करें</span>
          </button>
          <button
            type="button"
            onClick={() => setShowMereChunavSheet(true)}
            className="px-3 py-2 text-xs font-extrabold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            मेरे चुनाव ({effectivePhuleraData.roll.name}) ⌄
          </button>
          {currentUser ? (
            <button
              type="button"
              onClick={() => {
                signOut(auth).catch(() => {});
                triggerToast('लॉगआउट हो गया');
              }}
              className="px-3 py-2 text-xs font-extrabold text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>
                {userProfile?.displayName ||
                  currentUser.displayName ||
                  currentUser.email}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowLoginModal(true)}
              className="px-3.5 py-2 text-xs font-extrabold text-white bg-[#1D4ED8] rounded-xl hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Google लॉगिन</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Responsive Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-0 lg:px-6 py-0 lg:py-6">
        {route.screen === 'xray' ? (
          <div className="px-3 sm:px-0 py-3">
            <ReaXrayPanel
              currentRoute={route}
              activeFamily={activeFamily}
              phuleraData={effectivePhuleraData}
              liveSamples={liveSamples}
              liveConnected={liveConnected}
              liveVersion={liveVersion}
              liveFeed={liveFeed}
              lastInspectedApi={lastInspectedApi}
              onSimulateWorkerTick={handleSimulateWorkerTick}
              onNavigate={(r) => setRoute(r)}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Authentic Mobile-First Sarpanch Jeeto Replica Viewport */}
            <div className="lg:col-span-5 w-full max-w-[440px] mx-auto lg:mx-0 lg:rounded-3xl lg:overflow-hidden lg:border lg:border-slate-300 bg-[#F1F5F9]">
              {route.screen !== 'landing' && (
                <div
                  className={`px-3.5 py-2 text-[11px] font-extrabold flex items-center justify-between gap-2 border-b ${
                    scopedOfficialPortalReceipt
                      ? 'bg-emerald-950 text-emerald-100 border-emerald-800'
                      : 'bg-amber-950 text-amber-100 border-amber-800'
                  }`}
                >
                  {scopedOfficialPortalReceipt ? (
                    <div className="truncate">
                      ✓ ECI सत्यापित ·{' '}
                      {portalStorageTier === 'indexeddb+localstorage'
                        ? 'IndexedDB + LocalStorage'
                        : 'Client Storage'}{' '}
                      ({effectivePhuleraData.roll.booths.length} बूथ रोल ·{' '}
                      {tally.totalVoters.toLocaleString('en-IN')} वोटर)
                    </div>
                  ) : (
                    <div className="truncate">
                      ⚡ &apos;{activePanchayat.name}&apos; ({effectivePhuleraData.roll.booths.length} बूथ रोल · {tally.totalVoters.toLocaleString('en-IN')} वोटर)
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setRoute({ screen: 'rolls' })}
                      className="px-2 py-0.5 rounded bg-emerald-500/30 hover:bg-emerald-500/45 border border-emerald-400/40 text-white text-[10px] font-extrabold cursor-pointer"
                    >
                      बूथ रोल ({effectivePhuleraData.roll.booths.length}) →
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleActivatePanchayat(activePanchayat, true)
                      }
                      className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-white text-[10px] font-extrabold cursor-pointer"
                    >
                      {scopedOfficialPortalReceipt ? 'सिंक ↻' : 'CAPTCHA →'}
                    </button>
                  </div>
                </div>
              )}

              {route.screen === 'landing' && (
                <LandingScreen
                  onStartDemo={() => setRoute({ screen: 'home' })}
                  onOpenLogin={() => setShowLoginModal(true)}
                />
              )}

              {route.screen === 'home' && (
                <HomeDashboard
                  panchayatName={effectivePhuleraData.roll.name}
                  tehsilName={effectivePhuleraData.roll.tehsil}
                  districtName={effectivePhuleraData.roll.district}
                  isDemo={effectivePhuleraData.roll.demo}
                  tally={tally}
                  candidates={effectivePhuleraData.camp.candidates}
                  totalFamilies={families.length}
                  totalWards={effectivePhuleraData.roll.wards.length}
                  totalBooths={effectivePhuleraData.roll.booths.length}
                  topFamilies={sortedFamiliesBySize.slice(0, 3)}
                  allFamilies={families}
                  allVoters={effectivePhuleraData.roll.people}
                  leaningMap={leaningMap}
                  liveConnected={liveConnected}
                  liveVersion={liveVersion}
                  lastLiveEventText={liveFeed[0]?.detail || null}
                  onSimulateWorkerTick={handleSimulateWorkerTick}
                  onNavigate={(r) => setRoute(r)}
                  onUpdateVoterLeaning={handleUpdateVoterLeaning}
                  onOpenFamilyParchi={(fam) => setParchiModalFamilyId(fam.id)}
                  onShareWhatsApp={() => {
                    if (navigator.clipboard) {
                      navigator.clipboard
                        .writeText(window.location.href)
                        .catch(() => {});
                    }
                    triggerToast('ऐप लिंक कॉपी हो गया! WhatsApp पर भेजें');
                  }}
                  onOpenSettings={() => setRoute({ screen: 'more' })}
                  onOpenMereChunav={() => setShowMereChunavSheet(true)}
                  onOpenVideoWalkthrough={() => setShowVideoWalkthrough(true)}
                  onInstallApp={() =>
                    triggerToast(
                      'SarpanchJeeto-MP-v1.0.apk डाउनलोड शुरू हो गया! (बैरसिया AC #149 वर्ज़न)'
                    )
                  }
                  onToast={triggerToast}
                  authUserEmail={currentUser?.email || null}
                  authDisplayName={
                    userProfile?.displayName || currentUser?.displayName || null
                  }
                  onOpenLogin={() => {
                    setAuthModalError(null);
                    setShowLoginModal(true);
                  }}
                />
              )}

              {route.screen === 'kaam' && (
                <KaamScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  families={families}
                  tally={tally}
                  escalatedIds={escalatedFamilies}
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                  onOpenMereChunav={() => setShowMereChunavSheet(true)}
                />
              )}

              {route.screen === 'escalated' && (
                <EscalatedFamiliesScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  families={sortedFamiliesBySize}
                  escalatedIds={escalatedFamilies}
                  teamWorkerNames={teamWorkers.map((w) => w.name)}
                  onBack={() => setRoute({ screen: 'kaam' })}
                  onSelectFamily={(fid) =>
                    setRoute({ screen: 'family', familyId: fid })
                  }
                  onOpenMereChunav={() => setShowMereChunavSheet(true)}
                />
              )}

              {route.screen === 'chat' && (
                <SupportChatScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  onBack={() => setRoute({ screen: 'more' })}
                />
              )}

              {(route.screen === 'parivar' ||
                route.screen === 'parchis' ||
                route.screen === 'side') && (
                <ParivarListScreen
                  mode={route.screen}
                  initialWard={
                    route.screen === 'parivar' || route.screen === 'parchis'
                      ? route.ward
                      : null
                  }
                  initialTag={route.screen === 'parivar' ? route.tag : null}
                  activeSide={route.screen === 'side' ? route.side : 'us'}
                  fromKaam={route.screen === 'side' ? route.fromKaam : false}
                  panchayatName={effectivePhuleraData.roll.name}
                  wards={effectivePhuleraData.roll.wards}
                  tags={effectivePhuleraData.camp.tags}
                  candidates={effectivePhuleraData.camp.candidates}
                  escalatedFamilies={escalatedFamilies}
                  families={families}
                  tally={tally}
                  onBack={() =>
                    route.screen === 'side' && route.fromKaam
                      ? setRoute({ screen: 'kaam' })
                      : setRoute({ screen: 'home' })
                  }
                  onSelectFamily={(fid) =>
                    setRoute({ screen: 'family', familyId: fid })
                  }
                  onOpenFamilyParchi={(fam) => setParchiModalFamilyId(fam.id)}
                  onChangeSideTab={(newSide) =>
                    setRoute({ screen: 'side', side: newSide })
                  }
                  onNavigate={(r) => setRoute(r)}
                  onToast={triggerToast}
                />
              )}

              {route.screen === 'family' && (
                <FamilyDetailScreen
                  family={activeFamily}
                  treeRoots={activeFamilyTree}
                  castes={effectivePhuleraData.roll.castes}
                  candidates={effectivePhuleraData.camp.candidates}
                  tags={effectivePhuleraData.camp.tags}
                  voterTagsMap={voterTagsMap}
                  isEscalated={escalatedFamilies.includes(activeFamily.id)}
                  onBack={() => setRoute({ screen: 'parivar' })}
                  onNextFamily={() => {
                    const idx = sortedFamiliesBySize.findIndex(
                      (f) => f.id === activeFamily.id
                    );
                    const nextFam =
                      sortedFamiliesBySize[
                        (idx + 1) % sortedFamiliesBySize.length
                      ];
                    if (nextFam) {
                      setRoute({ screen: 'family', familyId: nextFam.id });
                    }
                  }}
                  onOpenParchi={() => setParchiModalFamilyId(activeFamily.id)}
                  onUpdateFamilyCaste={handleUpdateFamilyCaste}
                  onUpdateFamilyContact={handleUpdateFamilyContact}
                  onUpdateVoterLeaning={handleUpdateVoterLeaning}
                  onUpdateAllFamilyLeaning={handleUpdateAllFamilyLeaning}
                  onToggleVoterTag={handleToggleVoterTag}
                  onToggleEscalateFamily={handleToggleEscalateFamily}
                />
              )}

              {route.screen === 'janen' && (
                <JanenScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  demographics={demographics}
                  onBack={() => setRoute({ screen: 'home' })}
                  onSelectWard={(w) =>
                    setRoute({ screen: 'parivar', ward: w })
                  }
                  onOpenMereChunav={() => setShowMereChunavSheet(true)}
                />
              )}

              {route.screen === 'poll' && (
                <PollDayScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  myCandidateName={myCandidateName}
                  parchiSettings={parchiSettings}
                  totalBooths={effectivePhuleraData.roll.booths.length}
                  electionDateLabel={effectivePhuleraData.result.date}
                  families={families}
                  allVoters={effectivePhuleraData.roll.people}
                  leaningMap={leaningMap}
                  turnoutSet={turnoutSet}
                  tally={tally}
                  pollHideLeaning={pollHideLeaning}
                  onBack={() => setRoute({ screen: 'home' })}
                  onToggleVoterTurnout={handleToggleVoterTurnout}
                  onOpenFamilyParchi={(fam) => setParchiModalFamilyId(fam.id)}
                  onToast={triggerToast}
                />
              )}

              {route.screen === 'team' && (
                <TeamScreen
                  team={teamWorkers}
                  wardAssignments={wardAssignments}
                  wards={effectivePhuleraData.roll.wards}
                  todayActivity={todayActivity}
                  onBack={() => setRoute({ screen: 'home' })}
                  onAddWorker={handleAddWorker}
                  onToggleWorkerWard={handleToggleWorkerWard}
                />
              )}

              {(route.screen === 'result' || route.screen === 'start') && (
                <ResultsAndStartScreen
                  mode={route.screen}
                  phuleraData={effectivePhuleraData}
                  places={placesData}
                  plans={plansData}
                  liveSamples={liveSamples}
                  activePanchayatId={activePanchayat.id}
                  initialDistrictSlug={route.districtSlug}
                  initialBlockSlug={route.blockSlug}
                  initialGpId={route.gpId}
                  initialTab={
                    route.screen === 'result' ? route.tab : undefined
                  }
                  onBack={() => setRoute({ screen: 'home' })}
                  onActivatePanchayat={handleActivatePanchayat}
                  onInspectInXray={(url, payload) =>
                    setLastInspectedApi({ url, payload })
                  }
                  onOpenMereChunav={() => setShowMereChunavSheet(true)}
                  onToast={triggerToast}
                />
              )}

              {/* Multi-Step Election Onboarding, Plans & Jhalak Screens */}
              {route.screen === 'chunav' && (
                <ChunavScreen
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                />
              )}

              {route.screen === 'pick' && (
                <PickPanchayatScreen
                  electionType={route.electionType}
                  places={placesData}
                  initialDistrictSlug={route.districtSlug}
                  onBack={() => setRoute({ screen: 'chunav' })}
                  onNavigate={(r) => setRoute(r)}
                  onActivatePanchayat={handleActivatePanchayat}
                />
              )}

              {route.screen === 'wardpick' && (
                <WardPickScreen
                  gpId={route.gpId}
                  gpName={route.gpName}
                  tehsil={route.tehsil}
                  district={route.district}
                  voters={route.voters}
                  villages={route.villages}
                  onBack={() =>
                    setRoute({ screen: 'pick', electionType: 'ward' })
                  }
                  onSelectWardAndActivate={(gp, wardNum) => {
                    handleActivatePanchayat(gp);
                    setRoute({ screen: 'parivar', ward: wardNum });
                  }}
                />
              )}

              {route.screen === 'seats' && (
                <SeatPickScreen
                  kind={route.kind}
                  places={placesData}
                  onBack={() => setRoute({ screen: 'chunav' })}
                  onNavigate={(r) => setRoute(r)}
                  onActivatePanchayat={handleActivatePanchayat}
                />
              )}

              {route.screen === 'plans' && (
                <PlansCheckoutScreen
                  title={route.title || effectivePhuleraData.roll.name}
                  subtitle={
                    route.subtitle ||
                    `सरपंच चुनाव · ${effectivePhuleraData.roll.tehsil}, ${effectivePhuleraData.roll.district}`
                  }
                  gpCount={route.gpCount || 1}
                  voters={route.voters || effectivePhuleraData.roll.people.length}
                  gpToActivate={route.gpToActivate}
                  onBack={() => setRoute({ screen: 'chunav' })}
                  onOpenDemo={() => setRoute({ screen: 'home' })}
                  onActivate={() => {
                    if (route.gpToActivate) {
                      handleActivatePanchayat(route.gpToActivate);
                    } else {
                      setRoute({ screen: 'home' });
                      triggerToast('चुनाव मैनेजर अनलिमिटेड प्लान सक्रिय हो गया!');
                    }
                  }}
                />
              )}

              {route.screen === 'jhalak' && (
                <JhalakStepsScreen
                  gpId={route.gpId}
                  gpName={route.gpName}
                  tehsil={route.tehsil}
                  district={route.district}
                  voters={route.voters}
                  villages={route.villages}
                  initialStep={route.step || 1}
                  plans={plansData}
                  onBack={() =>
                    setRoute({ screen: 'pick', electionType: 'sarpanch' })
                  }
                  onNavigate={(r) => setRoute(r)}
                  onActivatePanchayat={handleActivatePanchayat}
                />
              )}

              {/* Search, Makan & Jati Screens */}
              {route.screen === 'search' && (
                <SearchScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  wards={effectivePhuleraData.roll.wards}
                  allVoters={effectivePhuleraData.roll.people}
                  families={families}
                  leaningMap={leaningMap}
                  initialWard={route.ward}
                  initialAgeBracket={route.ageBracket}
                  initialQuery={route.initialQuery}
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                  onUpdateVoterLeaning={handleUpdateVoterLeaning}
                />
              )}

              {route.screen === 'makan' && (
                <MakanScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  wards={effectivePhuleraData.roll.wards}
                  families={families}
                  initialWard={route.ward}
                  initialHouse={route.house}
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                  onOpenFamilyParchi={(fam) => setParchiModalFamilyId(fam.id)}
                />
              )}

              {route.screen === 'jati' && (
                <JatiScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  wards={effectivePhuleraData.roll.wards}
                  castes={effectivePhuleraData.roll.castes}
                  families={families}
                  initialWard={route.ward}
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                  onUpdateFamilyCaste={handleUpdateFamilyCaste}
                />
              )}

              {/* More (Settings), Ummidwar, ParchiSet, FastTick, Refer & Vansh Screens */}
              {route.screen === 'more' && (
                <MoreScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  tehsilName={effectivePhuleraData.roll.tehsil}
                  districtName={effectivePhuleraData.roll.district}
                  myCandidateName={myCandidateName}
                  candidates={effectivePhuleraData.camp.candidates}
                  tally={tally}
                  parchiSettings={parchiSettings}
                  pollHideLeaning={pollHideLeaning}
                  onTogglePollHideLeaning={(val) => {
                    setPollHideLeaning(val);
                    triggerToast(
                      val
                        ? 'पोलिंग स्क्रीन पर पक्ष-विपक्ष छुपा दिया गया'
                        : 'पोलिंग स्क्रीन पर पक्ष-विपक्ष दिखेगा'
                    );
                  }}
                  onOpenVideoWalkthrough={() => setShowVideoWalkthrough(true)}
                  onOpenMereChunav={() => setShowMereChunavSheet(true)}
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                  onResetServerDemo={handleClearAllTestRuns}
                  onToast={triggerToast}
                  authUser={
                    currentUser
                      ? {
                          displayName:
                            userProfile?.displayName || currentUser.displayName,
                          email: currentUser.email,
                        }
                      : null
                  }
                  cloudSynced={cloudSynced}
                  onGoogleLogin={() => {
                    setAuthModalError(null);
                    setShowLoginModal(true);
                  }}
                  onGoogleSignOut={handleGoogleSignOut}
                />
              )}

              {route.screen === 'ummidwar' && (
                <UmmidwarScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  candidates={effectivePhuleraData.camp.candidates}
                  tally={tally}
                  onBack={() => setRoute({ screen: 'more' })}
                  onSaveCandidatesList={handleSaveCandidatesList}
                />
              )}

              {route.screen === 'parchiset' && (
                <ParchiSetScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  myCandidateName={myCandidateName}
                  parchiSettings={parchiSettings}
                  sampleFamily={sortedFamiliesBySize[0]}
                  onBack={() => setRoute({ screen: 'more' })}
                  onUpdateParchiSettings={(next) => {
                    setParchiSettings(next);
                    triggerToast('पर्ची व पोस्टर सेटिंग अपडेट हो गई');
                  }}
                  onOpenSampleParchi={() =>
                    setParchiModalFamilyId(sortedFamiliesBySize[0]?.id || null)
                  }
                />
              )}

              {route.screen === 'tick' && (
                <FastTickScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  wards={effectivePhuleraData.roll.wards}
                  allVoters={effectivePhuleraData.roll.people}
                  leaningMap={leaningMap}
                  turnoutSet={turnoutSet}
                  onBack={() => setRoute({ screen: 'home' })}
                  onToggleVoterTurnout={handleToggleVoterTurnout}
                />
              )}

              {route.screen === 'refer' && (
                <ReferScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  myCandidateName={myCandidateName}
                  onBack={() => setRoute({ screen: 'more' })}
                  onToast={triggerToast}
                />
              )}

              {route.screen === 'vansh' && (
                <VanshScreen
                  panchayatName={effectivePhuleraData.roll.name}
                  families={sortedFamiliesBySize}
                  onBack={() => setRoute({ screen: 'more' })}
                  onNavigate={(r) => setRoute(r)}
                  onToast={triggerToast}
                />
              )}

              {route.screen === 'rolls' && (
                <BoothRollManagerScreen
                  activePanchayat={{
                    id: activePanchayat.id,
                    name: effectivePhuleraData.roll.name,
                    tehsil: effectivePhuleraData.roll.tehsil,
                    district: effectivePhuleraData.roll.district,
                    voters: tally.totalVoters,
                    villages: activePanchayat.villages,
                  }}
                  dataset={effectivePhuleraData}
                  officialPortalReceipt={scopedOfficialPortalReceipt}
                  onBack={() => setRoute({ screen: 'home' })}
                  onNavigate={(r) => setRoute(r)}
                  onApplyUpdatedBoothRolls={handleApplyUpdatedBoothRolls}
                  onToast={triggerToast}
                />
              )}
            </div>

            {/* Right Column (Desktop Companion): Synchronized REA Reverse-Engineering & Live Data Studio */}
            <div className="hidden lg:block lg:col-span-7 sticky top-20">
              <ReaXrayPanel
                currentRoute={route}
                activeFamily={activeFamily}
                phuleraData={effectivePhuleraData}
                liveSamples={liveSamples}
                liveConnected={liveConnected}
                liveVersion={liveVersion}
                liveFeed={liveFeed}
                lastInspectedApi={lastInspectedApi}
                onSimulateWorkerTick={handleSimulateWorkerTick}
                onNavigate={(r) => setRoute(r)}
              />
            </div>
          </div>
        )}
      </main>

      {/* "मेरे चुनाव" Bottom Sheet (matches XRecorder 01:43 & 02:02) */}
      <MereChunavSheet
        open={showMereChunavSheet}
        activePanchayatId={activePanchayat.id}
        activePanchayatName={effectivePhuleraData.roll.name}
        quickSwitchPanchayats={quickSwitchPanchayats}
        onClose={() => setShowMereChunavSheet(false)}
        onNavigate={(r) => setRoute(r)}
        onSelectPanchayat={handleActivatePanchayat}
      />

      {/* Official 2-Minute Video Walkthrough Modal (plays /assets/aistudio/app-v3_48a410dd.mp4) */}
      <VideoWalkthroughModal
        open={showVideoWalkthrough}
        onClose={() => setShowVideoWalkthrough(false)}
      />

      {/* Printable Family Voter Parchi Modal */}
      <ParchiSlipModal
        family={parchiModalFamily}
        panchayatName={effectivePhuleraData.roll.name}
        candidateName={myCandidateName}
        parchiSettings={parchiSettings}
        onOpenSettings={() => {
          setParchiModalFamilyId(null);
          setRoute({ screen: 'parchiset' });
        }}
        onClose={() => setParchiModalFamilyId(null)}
      />

      {/* Login Modal */}
      {showLoginModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="लॉगइन करें"
        >
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 space-y-4 border border-slate-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">
                {currentUser
                  ? 'आपका Google खाता'
                  : 'सरपंच जीतो (म.प्र.) में लॉगइन करें'}
              </h3>
              <button
                type="button"
                aria-label="बंद करें"
                onClick={() => setShowLoginModal(false)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {currentUser ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1">
                  <div className="text-sm font-extrabold text-emerald-950">
                    {userProfile?.displayName || currentUser.displayName || 'सरपंच उम्मीदवार'}
                  </div>
                  <div className="text-xs text-emerald-800">{currentUser.email}</div>
                  <div className="text-[11px] font-bold text-emerald-700 pt-1">
                    ✓ Firebase क्लाउड सिंक सक्रिय ·{' '}
                    {userProfile?.assignedPanchayatName || effectivePhuleraData.roll.name}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    handleGoogleSignOut();
                    setShowLoginModal(false);
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-sm font-extrabold cursor-pointer flex items-center justify-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Google खाते से लॉगआउट करें</span>
                </button>
              </div>
            ) : (
              <>
                <p className="text-xs text-slate-600 leading-relaxed">
                  अपने Google खाते से लॉगइन करके वोटों का हिसाब, पक्ष-विपक्ष, फ़ोन नंबर और
                  बूथ टिक Firebase क्लाउड में सुरक्षित रखें।
                </p>

                {isAndroidStandaloneApkWebView() ? (
                  <div className="space-y-2.5">
                    <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                      <strong>Android APK सूचना:</strong> Google सुरक्षा नीति के कारण
                      इन-ऐप WebView में Google पॉपअप लॉगिन ब्लॉक होता है। ऑफ़लाइन APK
                      बिना लॉगिन के पूरा काम करता है; क्लाउड सिंक के लिए Chrome में खोलें:
                    </div>
                    <a
                      href={LIVE_WEB_AUTH_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full py-3 px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-extrabold flex items-center justify-center gap-2"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Chrome में खोलकर Google लॉगिन करें</span>
                    </a>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={authSubmitting}
                    onClick={handleGoogleSignIn}
                    className="w-full py-3 px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-extrabold cursor-pointer flex items-center justify-center gap-2"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>
                      {authSubmitting
                        ? 'Google लॉगिन हो रहा है...'
                        : `Google से लॉगइन करें (${effectivePhuleraData.roll.name})`}
                    </span>
                  </button>
                )}

                {authModalError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold leading-relaxed">
                    {authModalError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowLoginModal(false);
                    setRoute({ screen: 'chunav' });
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
                >
                  म.प्र. की नई पंचायत चुनें (55 ज़िले)
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Settings Modal with Live Candidate Editor */}
      {showSettingsModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="चुनाव सेटिंग"
        >
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 space-y-4 border border-slate-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">
                {effectivePhuleraData.roll.name} · चुनाव सेटिंग
              </h3>
              <button
                type="button"
                aria-label="बंद करें"
                onClick={() => setShowSettingsModal(false)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCandidates} className="space-y-3 text-xs">
              <div className="font-bold text-slate-600">
                उम्मीदवारों के नाम बदलें (लाइव सेव):
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#15803D] mb-1">
                  आपका नाम (पक्ष उम्मीदवार):
                </label>
                <input
                  type="text"
                  required
                  value={editCand1}
                  onChange={(e) => setEditCand1(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50/40 font-extrabold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#B91C1C] mb-1">
                  मुख्य विरोधी उम्मीदवार 1:
                </label>
                <input
                  type="text"
                  required
                  value={editCand2}
                  onChange={(e) => setEditCand2(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-red-300 bg-red-50/40 font-extrabold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#5B21B6] mb-1">
                  विरोधी उम्मीदवार 2:
                </label>
                <input
                  type="text"
                  required
                  value={editCand3}
                  onChange={(e) => setEditCand3(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-purple-300 bg-purple-50/40 font-extrabold text-slate-900"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-extrabold cursor-pointer"
              >
                उम्मीदवार नाम सेव करें
              </button>
            </form>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <button
                type="button"
                onClick={handleClearAllTestRuns}
                className="w-full py-2.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-900 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>सभी टेस्ट रन साफ़ करें (Clear All Test Runs)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  postLiveMutation({ type: 'reset_demo' });
                  setShowSettingsModal(false);
                  triggerToast('डेटा शुरुआती स्थिति में रीसेट कर दिया गया');
                }}
                className="w-full py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>वर्तमान पंचायत रीसेट करें</span>
              </button>
              <a
                href="/releases/SarpanchJeeto-MP-v1.0.apk"
                download="SarpanchJeeto-MP-v1.0.apk"
                className="w-full py-2.5 rounded-xl bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Android APK डाउनलोड करें (SarpanchJeeto-MP-v1.0.apk)</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Post-Selection Official ECI Portal Roll Selector Wrapper + CAPTCHA Verification -> Saves to LocalStorage */}
      {pendingPortalGp && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-3 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="आधिकारिक ECI मतदाता सूची रोल सेलेक्टर और CAPTCHA सत्यापन"
        >
          <div className="bg-white rounded-3xl max-w-lg w-full p-4 sm:p-5 space-y-3.5 border-2 border-[#1D4ED8] my-auto max-h-[94vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 text-[#1D4ED8] text-[10px] font-extrabold border border-blue-200 mb-1">
                  <span>ECI लॉगिन-मुक्त रोल सेलेक्टर रैपर · 1-बार सत्यापन</span>
                </div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  ग्राम पंचायत &apos;{pendingPortalGp.name}&apos; — बूथ रोल चुनें
                </h3>
                <p className="text-xs text-slate-500 font-semibold">
                  {pendingPortalGp.tehsil} · {pendingPortalGp.district}
                </p>
              </div>
              <button
                type="button"
                aria-label="बंद करें"
                onClick={() => setPendingPortalGp(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {portalGpMatch && (
              <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200 space-y-2.5 text-xs">
                {/* Assembly Constituency (AC) Selector */}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-600 shrink-0">
                    विधानसभा (AC):
                  </span>
                  {Array.isArray(portalGpMatch.allDistrictAcs) &&
                  portalGpMatch.allDistrictAcs.length > 1 ? (
                    <select
                      aria-label="विधानसभा क्षेत्र चुनें"
                      value={portalGpMatch.acNumber}
                      onChange={(e) =>
                        handlePortalSwitchAc(Number(e.target.value))
                      }
                      className="text-xs font-extrabold text-slate-900 bg-white border border-slate-300 rounded-lg px-2 py-1 max-w-[250px] truncate"
                    >
                      {portalGpMatch.allDistrictAcs.map((ac: any) => (
                        <option key={ac.acNumber} value={ac.acNumber}>
                          #{ac.acNumber} - {ac.acNameHi} (
                          {ac.boothCount ||
                            ac.totalParts ||
                            portalGpMatch.candidateBooths?.length ||
                            312}{' '}
                          बूथ)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-extrabold text-slate-900">
                      #{portalGpMatch.acNumber} - {portalGpMatch.acNameHi} (
                      {portalGpMatch.districtCd})
                    </span>
                  )}
                </div>

                {/* Multi-Booth Roll Selector Wrapper Header */}
                <div className="space-y-1.5 pt-1 border-t border-slate-200">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-slate-800">
                      मतदान केंद्र / भाग संख्या चुनें ({portalSelectedPartNumbers.length}{' '}
                      चयनित):
                    </span>
                    <div className="flex items-center gap-1.5">
                      {Number(portalGpMatch.acNumber) === 149 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPortalSelectedPartNumbers([1, 2, 3, 4])
                          }
                          className="px-2 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-[10px] font-extrabold cursor-pointer"
                        >
                          भाग 1–4 (सूरज पुरा क्लस्टर) चुनें
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const firstP =
                            portalGpMatch.candidateBooths?.[0]?.partNumber || 1;
                          setPortalSelectedPartNumbers([firstP]);
                        }}
                        className="px-2 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 text-[10px] font-bold cursor-pointer"
                      >
                        सिर्फ़ 1 बूथ
                      </button>
                    </div>
                  </div>

                  {/* Search Input across AC Booths */}
                  <input
                    type="text"
                    value={portalBoothSearch}
                    onChange={(e) => setPortalBoothSearch(e.target.value)}
                    placeholder={`AC #${portalGpMatch.acNumber} के सभी ${
                      portalGpMatch.candidateBooths?.length || ''
                    } बूथों में भाग संख्या या गाँव खोजें...`}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                  />

                  {/* Scrollable Multi-Select Booth Roll List */}
                  <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                    {(portalGpMatch.candidateBooths || [])
                      .filter((b: any) => {
                        if (!portalBoothSearch.trim()) return true;
                        const q = portalBoothSearch.trim();
                        return (
                          String(b.partNumber).includes(q.toLowerCase()) ||
                          matchesSearchQuery(
                            [b.partNumber, b.partName, b.partNameHi],
                            q
                          )
                        );
                      })
                      .slice(0, 450)
                      .map((b: any) => {
                        const isChecked = portalSelectedPartNumbers.includes(
                          Number(b.partNumber)
                        );
                        const officialMeta =
                          Number(portalGpMatch.acNumber) === 149
                            ? AC149_BERASIA_OFFICIAL_ROLL_PARTS[
                                Number(b.partNumber)
                              ]
                            : undefined;
                        return (
                          <div
                            key={b.partId || b.partNumber}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs ${
                              isChecked ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                            }`}
                          >
                            <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() =>
                                  handleTogglePortalPartSelection(
                                    Number(b.partNumber)
                                  )
                                }
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                              />
                              <div className="truncate">
                                <span className="font-extrabold text-slate-900">
                                  भाग #{b.partNumber}: {b.partName}
                                </span>
                                {officialMeta ? (
                                  <span className="ml-1.5 inline-flex items-center px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-900 text-[10px] font-extrabold">
                                    ✓ {officialMeta.totalVoters} वोटर (
                                    {officialMeta.maleVoters} पु. /{' '}
                                    {officialMeta.femaleVoters} म.)
                                  </span>
                                ) : (
                                  <span className="ml-1 text-[10px] text-slate-400">
                                    (ID #{b.partId})
                                  </span>
                                )}
                              </div>
                            </label>
                            {(officialMeta?.localPdfUrl || b.officialPdfUrl) && (
                              <a
                                href={
                                  officialMeta?.localPdfUrl || b.officialPdfUrl
                                }
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] border border-blue-200 text-[10px] font-extrabold"
                              >
                                असली PDF ↗
                              </a>
                            )}
                          </div>
                        );
                      })}
                  </div>

                  {/* Direct Local Official ECI PDF Roll Importer */}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-[11px] font-extrabold cursor-pointer">
                      <span>📄 डाउनलोड की गई ECI PDF फ़ाइलें जोड़ें (Optional)</span>
                      <input
                        type="file"
                        accept=".pdf"
                        multiple
                        onChange={handleImportOfficialEciPdfs}
                        className="hidden"
                      />
                    </label>
                    <span className="text-[10px] font-bold text-emerald-800">
                      बिना ECI लॉगिन · सिंगल-पार्ट फेच
                    </span>
                  </div>

                  {portalImportedPdfFiles.length > 0 && (
                    <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-2.5 text-[11px] text-indigo-950 space-y-2">
                      <div className="font-extrabold">
                        ऑन-डिवाइस DCTDecode JPEG स्ट्रीम एक्सट्रैक्टर:{' '}
                        {portalImportedPdfFiles
                          .map(
                            (f) =>
                              `${
                                f.partNumber ? `भाग #${f.partNumber}` : f.name
                              } (${f.sizeKb} KB · ${
                                f.extractedSummary?.totalPages || 0
                              } पेज · ~${
                                f.extractedSummary
                                  ?.estimatedVoterBoxesCapacity || 0
                              } वोटर बॉक्स)`
                          )
                          .join(' · ')}
                      </div>
                      {portalImportedPdfFiles[0]?.extractedSummary
                        ?.coverPageJpegDataUrl && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <div className="bg-white rounded-lg p-1.5 border border-indigo-200">
                            <div className="text-[10px] font-bold text-slate-600 mb-1">
                              पेज 1 (मुख्य विवरण · 1239×1754 JPEG):
                            </div>
                            <img
                              src={
                                portalImportedPdfFiles[0].extractedSummary
                                  .coverPageJpegDataUrl
                              }
                              alt="ECI PDF Cover Page 1"
                              className="w-full h-28 object-cover object-top rounded border border-slate-200"
                            />
                          </div>
                          {portalImportedPdfFiles[0]?.extractedSummary
                            ?.firstVoterGridPageJpegDataUrl && (
                            <div className="bg-white rounded-lg p-1.5 border border-indigo-200">
                              <div className="text-[10px] font-bold text-slate-600 mb-1">
                                पेज 3 (3×10 = 30 वोटर ग्रिड · 1239×1754 JPEG):
                              </div>
                              <img
                                src={
                                  portalImportedPdfFiles[0].extractedSummary
                                    .firstVoterGridPageJpegDataUrl
                                }
                                alt="ECI PDF 30-Voter Grid Page 3"
                                className="w-full h-28 object-cover object-top rounded border border-slate-200"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            <form
              onSubmit={handlePortalCaptchaVerifySubmit}
              className="space-y-3"
            >
              <div className="bg-blue-50/60 rounded-2xl p-3.5 border border-blue-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800">
                    आधिकारिक ECI CAPTCHA भरें ({portalCaptchaSecondsLeft}s शेष):
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handlePlayAudioCaptcha}
                      disabled={!portalCaptcha?.captchaId || portalCaptchaLoading}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-blue-200 text-[11px] font-extrabold text-[#1D4ED8] hover:bg-blue-50 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>सुनें</span>
                    </button>
                    <button
                      type="button"
                      onClick={refreshPortalCaptchaOnly}
                      disabled={portalCaptchaLoading}
                      className="text-xs font-extrabold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {portalCaptchaLoading ? 'लोड हो रहा...' : 'नया CAPTCHA ↻'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {portalCaptcha?.dataUrl ? (
                    <img
                      src={portalCaptcha.dataUrl}
                      alt="Official ECI Captcha"
                      className="h-14 w-36 object-contain rounded-xl border-2 border-slate-300 bg-white px-1.5 shrink-0"
                    />
                  ) : (
                    <div className="h-14 w-36 rounded-xl border border-slate-300 bg-white flex items-center justify-center text-[11px] font-bold text-slate-400 shrink-0">
                      {portalCaptchaLoading
                        ? 'CAPTCHA आ रहा है...'
                        : 'CAPTCHA अनुपलब्ध'}
                    </div>
                  )}

                  <input
                    type="text"
                    required
                    maxLength={6}
                    autoFocus
                    value={portalCaptchaInput}
                    onChange={(e) =>
                      setPortalCaptchaInput(
                        e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)
                      )
                    }
                    placeholder="6 अक्षर यहाँ लिखें"
                    className="w-full px-3.5 py-3 rounded-xl border-2 border-[#1D4ED8] bg-white text-base font-extrabold tracking-widest text-slate-900 placeholder:text-xs placeholder:tracking-normal placeholder:font-semibold"
                  />
                </div>

                {portalCaptchaSecondsLeft === 0 && !portalCaptchaError && (
                  <div className="text-xs font-extrabold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    CAPTCHA की समय-सीमा (180s) समाप्त हो गई है। कृपया &apos;नया CAPTCHA ↻&apos; दबाएँ।
                  </div>
                )}

                {portalCaptchaError && (
                  <div className="text-xs font-extrabold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                    {portalCaptchaError}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={portalVerifySubmitting || portalCaptchaLoading}
                className="w-full py-3.5 px-4 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-sm font-extrabold cursor-pointer flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4" />
                <span>
                  {portalVerifySubmitting
                    ? 'आधिकारिक ECI पोर्टल से सत्यापित हो रहा है...'
                    : `चयनित ${portalSelectedPartNumbers.length} बूथ रोल (भाग #${portalSelectedPartNumbers.join(
                        ','
                      )}) सत्यापित व सेव करें`}
                </span>
              </button>
            </form>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-[11px] text-emerald-900 font-semibold leading-relaxed">
              💡 <strong>ECI बैच लॉगिन बाईपास (Selected Rolls Only):</strong>{' '}
              ECI पोर्टल पर एक साथ पूरा बैच डाउनलोड करने पर लॉगिन/साइनअप मांगा जाता है,
              लेकिन <strong>चयनित बूथ रोल (`partNumberList: [partNo]`)</strong> बिना लॉगिन के
              सीधे सत्यापित होते हैं और आपके फोन के <strong>IndexedDB + LocalStorage</strong> में सेव हो जाते हैं।
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-2 border border-slate-700"
        >
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}

export default App;
