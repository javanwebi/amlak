import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setAuthToken } from '../api/client';
import type {
  AdvisorRecord,
  HeroSlideRecord,
  NeighborhoodRecord,
  PublicProperty,
  PublicUser,
} from '../types';
import { BRAND_ADVISORS_PUBLIC } from '../utils/propertyLogic';
