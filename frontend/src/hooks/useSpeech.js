import { useState, useRef, useCallback, useEffect } from 'react';

export function useSpeech({ onResult }) {
    const [isListening, setIsListening] = useState(false);
    const recognitionRef = useRef(null);
    // Store the latest onResult in a ref so recognition.onresult always calls
    // the current version without needing to recreate the SpeechRecognition object.
    const onResultRef = useRef(onResult);

    useEffect(() => {
        onResultRef.current = onResult;
    }, [onResult]);

    // Create the SpeechRecognition instance only once on mount.
    useEffect(() => {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) return;

        const recognition = new SpeechRecognition();
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = 'en-US';

        recognition.onresult = (event) => {
            const transcript = event.results[0][0].transcript;
            if (transcript && onResultRef.current) {
                onResultRef.current(transcript);
            }
        };

        recognition.onend = () => setIsListening(false);
        recognition.onerror = () => setIsListening(false);

        recognitionRef.current = recognition;

        return () => {
            recognition.abort();
        };
    }, []); // Empty deps — created once, uses ref for callback

    const startListening = useCallback(() => {
        if (recognitionRef.current && !isListening) {
            recognitionRef.current.start();
            setIsListening(true);
        }
    }, [isListening]);

    const stopListening = useCallback(() => {
        if (recognitionRef.current && isListening) {
            recognitionRef.current.stop();
            setIsListening(false);
        }
    }, [isListening]);

    const toggleListening = useCallback(() => {
        if (isListening) stopListening();
        else startListening();
    }, [isListening, startListening, stopListening]);

    const supported = !!(window.SpeechRecognition || window.webkitSpeechRecognition);

    return { isListening, startListening, stopListening, toggleListening, supported };
}
