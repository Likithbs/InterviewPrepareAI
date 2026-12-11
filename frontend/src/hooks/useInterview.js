import { useCallback, useEffect, useRef, useState } from 'react';

import { endInterview, sendChatMessage, startInterview, textToSpeech } from '../api';
import { useLiveInterview } from './useLiveInterview';

function createMessage(role, text, overrides = {}) {
    return {
        id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role,
        text,
        timestamp: Date.now(),
        streaming: false,
        ...overrides,
    };
}

function buildOpeningPrompt(durationMinutes = 10, numQuestions = 1) {
    return (
        'The interview is starting now. Begin the real interview with a brief introduction, '
        + `mention that the planned duration is ${durationMinutes} minutes `
        + `with ${numQuestions} question${numQuestions > 1 ? 's' : ''}, `
        + 'and ask the first question.'
    );
}

function findLastStreamingIndex(messages, role) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index].role === role && messages[index].streaming) {
            return index;
        }
    }
    return -1;
}

export function useInterview(getToken) {
    const [sessionId, setSessionId] = useState(null);
    const [messages, setMessages] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isStarting, setIsStarting] = useState(false);
    const [isFallbackSpeaking, setIsFallbackSpeaking] = useState(false);
    const [summary, setSummary] = useState(null);
    const [scorecard, setScorecard] = useState(null);
    const [liveError, setLiveError] = useState('');
    const [liveEnabled, setLiveEnabled] = useState(false);

    const codeRef = useRef('');
    const audioRef = useRef(null);
    const sessionConfigRef = useRef(null);
    const messagesRef = useRef([]);
    const liveConnectPromiseRef = useRef(null);
    const fallbackOpeningBootstrappedRef = useRef(false);
    const liveBootstrapFailedRef = useRef(false);
    const liveSupportedRef = useRef(false);
    const liveConnectedRef = useRef(false);

    useEffect(() => {
        messagesRef.current = messages;
    }, [messages]);

    const setCode = useCallback((code) => {
        codeRef.current = code;
    }, []);

    const upsertStreamingMessage = useCallback((role, text, final = false) => {
        const nextText = (text || '').trim();
        if (!nextText) {
            return;
        }

        setMessages((previous) => {
            const next = [...previous];
            const streamingIndex = findLastStreamingIndex(next, role);

            if (streamingIndex >= 0) {
                next[streamingIndex] = {
                    ...next[streamingIndex],
                    text: nextText,
                    streaming: !final,
                };
                return next;
            }

            next.push(createMessage(role, nextText, { streaming: !final }));
            return next;
        });
    }, []);

    const finalizeStreamingRole = useCallback((role) => {
        setMessages((previous) => {
            const next = [...previous];
            const streamingIndex = findLastStreamingIndex(next, role);
            if (streamingIndex >= 0) {
                next[streamingIndex] = {
                    ...next[streamingIndex],
                    streaming: false,
                };
            }
            return next;
        });
    }, []);

    const bootstrapFallbackOpening = useCallback(async () => {
        if (!sessionId || fallbackOpeningBootstrappedRef.current || messagesRef.current.length > 0) {
            return;
        }

        fallbackOpeningBootstrappedRef.current = true;
        setIsLoading(true);

        try {
            const token = getToken ? await getToken() : null;
            const response = await sendChatMessage(
                sessionId,
                buildOpeningPrompt(
                    sessionConfigRef.current?.duration_minutes || 10,
                    sessionConfigRef.current?.num_questions || 1
                ),
                codeRef.current,
                token
            );

            if (response.success) {
                setMessages([createMessage('ai', response.response)]);
            }
        } catch (error) {
            console.error('Failed to bootstrap fallback opening:', error);
            setMessages([
                createMessage(
                    'ai',
                    'Gemini Live could not start, and the fallback opening message also failed. Please try reconnecting.'
                ),
            ]);
        } finally {
            setIsLoading(false);
        }
    }, [sessionId]);

    const handleLiveEvent = useCallback((event) => {
        if (event.type === 'user_transcript') {
            upsertStreamingMessage('user', event.text, event.final);
            return;
        }

        if (event.type === 'assistant_transcript') {
            upsertStreamingMessage('ai', event.text, event.final);
            return;
        }

        if (event.type === 'interrupted') {
            finalizeStreamingRole('ai');
            return;
        }

        if (event.type === 'warning') {
            setLiveError(event.detail || 'Gemini Live warning.');
            return;
        }

        if (event.type === 'error') {
            setLiveError(event.detail || 'Gemini Live failed.');
            return;
        }

        if (event.type === 'socket_closed' && event.detail) {
            setLiveError(event.detail);
        }
    }, [finalizeStreamingRole, upsertStreamingMessage]);

    const live = useLiveInterview({
        sessionId,
        getToken,
        onEvent: handleLiveEvent,
    });
    const {
        supported: liveSupported,
        isConnecting: isLiveConnecting,
        isConnected: isLiveConnected,
        isMicActive,
        isModelSpeaking,
        error: liveConnectionError,
        connect: connectLive,
        disconnect: disconnectLive,
        sendTextTurn,
        toggleMicrophone,
        setPlaybackEnabled,
    } = live;

    useEffect(() => {
        liveSupportedRef.current = liveSupported;
    }, [liveSupported]);

    useEffect(() => {
        liveConnectedRef.current = isLiveConnected;
    }, [isLiveConnected]);

    const ensureLiveConnection = useCallback(async () => {
        if (!sessionId) {
            return false;
        }

        if (!liveEnabled) {
            await bootstrapFallbackOpening();
            return false;
        }

        if (liveBootstrapFailedRef.current) {
            return false;
        }

        if (!liveSupportedRef.current) {
            liveBootstrapFailedRef.current = true;
            setLiveError('This browser cannot open Gemini Live audio. Falling back to text mode.');
            await bootstrapFallbackOpening();
            return false;
        }

        if (liveConnectedRef.current) {
            return true;
        }

        if (liveConnectPromiseRef.current) {
            return liveConnectPromiseRef.current;
        }

        liveConnectPromiseRef.current = connectLive()
            .then(() => {
                setLiveError('');
                return true;
            })
            .catch(async (error) => {
                liveBootstrapFailedRef.current = true;
                setLiveError(error.message || 'Gemini Live could not be started.');
                await bootstrapFallbackOpening();
                return false;
            })
            .finally(() => {
                liveConnectPromiseRef.current = null;
            });

        return liveConnectPromiseRef.current;
    }, [bootstrapFallbackOpening, connectLive, liveEnabled, sessionId]);

    const start = useCallback(async (config) => {
        setIsStarting(true);
        setSummary(null);
        setScorecard(null);
        setMessages([]);
        setLiveError('');
        sessionConfigRef.current = config;
        fallbackOpeningBootstrappedRef.current = false;
        liveBootstrapFailedRef.current = false;
        setLiveEnabled(config.conversation_mode === 'live' && config.duration_minutes <= 10);

        try {
            const token = getToken ? await getToken() : null;
            const response = await startInterview(config, token);
            if (response.success) {
                setSessionId(response.session_id);

                if (response.opening_message) {
                    setMessages([createMessage('ai', response.opening_message)]);
                }

                return response;
            }

            throw new Error('Interview start did not succeed.');
        } catch (error) {
            console.error('Failed to start interview:', error);
            throw error;
        } finally {
            setIsStarting(false);
        }
    }, []);

    const sendMessage = useCallback(async (text) => {
        const cleanedText = (text || '').trim();
        if (!sessionId || !cleanedText) {
            return;
        }

        setMessages((previous) => [...previous, createMessage('user', cleanedText)]);

        try {
            const liveReady = await ensureLiveConnection();
            if (liveReady) {
                sendTextTurn(cleanedText, codeRef.current);
                return;
            }

            setIsLoading(true);
            const token = getToken ? await getToken() : null;
            const response = await sendChatMessage(sessionId, cleanedText, codeRef.current, token);
            if (response.success) {
                setMessages((previous) => [
                    ...previous,
                    createMessage('ai', response.response),
                ]);
            }
        } catch (error) {
            console.error('Chat error:', error);
            setMessages((previous) => [
                ...previous,
                createMessage('ai', 'Sorry, I encountered an error. Please try again.'),
            ]);
        } finally {
            setIsLoading(false);
        }
    }, [ensureLiveConnection, sendTextTurn, sessionId]);

    const end = useCallback(async () => {
        if (!sessionId) {
            return null;
        }

        setIsLoading(true);

        try {
            await disconnectLive();
            const token = getToken ? await getToken() : null;
            const response = await endInterview(sessionId, codeRef.current, token);
            if (response.success) {
                setSummary(response.summary);
                setScorecard(response.scorecard || null);
                return response.summary;
            }
        } catch (error) {
            console.error('End interview error:', error);
            setSummary('Failed to generate summary. Please try again.');
        } finally {
            setIsLoading(false);
        }

        return null;
    }, [disconnectLive, sessionId]);

    const speakWithWebSpeech = useCallback((text) => {
        if (!window.speechSynthesis) {
            return;
        }

        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-US';
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        setIsFallbackSpeaking(true);
        utterance.onend = () => setIsFallbackSpeaking(false);
        utterance.onerror = () => setIsFallbackSpeaking(false);
        window.speechSynthesis.speak(utterance);
    }, []);

    const speakMessage = useCallback(async (text) => {
        if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current = null;
        }
        window.speechSynthesis?.cancel();

        try {
            const blob = await textToSpeech(text);
            if (blob && blob.size > 0) {
                const url = URL.createObjectURL(blob);
                const audio = new Audio(url);
                audioRef.current = audio;
                setIsFallbackSpeaking(true);
                audio.onended = () => {
                    setIsFallbackSpeaking(false);
                    audioRef.current = null;
                    URL.revokeObjectURL(url);
                };
                audio.onerror = () => {
                    setIsFallbackSpeaking(false);
                    audioRef.current = null;
                    URL.revokeObjectURL(url);
                };
                await audio.play();
                return;
            }

            speakWithWebSpeech(text);
        } catch (error) {
            if (error.ttsUnavailable) {
                console.warn('Gemini TTS unavailable, falling back to Web Speech API');
                speakWithWebSpeech(text);
            } else {
                console.error('TTS error:', error);
                setIsFallbackSpeaking(false);
            }
        }
    }, [speakWithWebSpeech]);

    const setLivePlaybackEnabled = useCallback((enabled) => {
        setPlaybackEnabled(enabled);

        if (!enabled) {
            window.speechSynthesis?.cancel();

            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current = null;
            }

            setIsFallbackSpeaking(false);
        }
    }, [setPlaybackEnabled]);

    return {
        sessionId,
        messages,
        isLoading,
        isStarting,
        isSpeaking: isFallbackSpeaking || isModelSpeaking,
        summary,
        scorecard,
        liveError: liveError || liveConnectionError,
        isLiveConnecting,
        isLiveConnected,
        isMicActive,
        liveEnabled,
        liveSupported,
        start,
        sendMessage,
        end,
        setCode,
        speakMessage,
        ensureLiveConnection,
        disconnectLive,
        toggleMicrophone,
        setLivePlaybackEnabled,
    };
}
