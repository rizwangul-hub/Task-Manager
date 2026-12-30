import { createContext, useContext } from 'react';

export const TimerContext = createContext(null);
export const useTimer = () => useContext(TimerContext);
