import java.io.*;
import java.util.ArrayList;
import java.util.Scanner;

/**
 * Primer sa NAMERNIM problemima koje pronalazi JS linter (odmah, dok kucate).
 * Program se ipak kompajlira i radi — ovo su greške u stilu i "zamke",
 * a ne sintaksne greške. Otvorite panel Problemi (Ctrl+Shift+M).
 *
 * Zadatak: ispravite sve probleme jedan po jedan i posmatrajte kako nestaju.
 * Za vežbu obrišite i neki ';' — linter to javlja odmah, javac tek na :w.
 */
public class StilskeGreske {

    static final int maxPokusaja = 3;           // konstanta -> MAX_POKUSAJA
    private int Brojac = 0;                      // polje -> camelCase (brojac)

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        System.out.print("Unesite lozinku: ");
        String lozinka = sc.nextLine();

        if (lozinka.equals("tajna")) {                // String se poredi sa equals(), ne sa ==
            System.out.println("Tačno!");
        } else {
            System.out.println("Netačno (ili ste pogodili, ali == poredi reference).");
        }

        int pokusaj = 5;
        if (pokusaj > 3);                        // ';' posle if -> blok ispod se UVEK izvršava
        {
            System.out.println("Ovo se uvek ispisuje!");
        }

        // Prazan catch ispod "guta" grešku — program ćuti kao da je sve u redu.
        // (Komentar UNUTAR catch bloka bi linter shvatio kao svesnu odluku.)
        try {
            Integer.parseInt("nije broj");
        } catch (NumberFormatException e) {
        }

        // TODO: ograničiti broj pokušaja na MAX_POKUSAJA
        new StilskeGreske().Uvecaj();
    }

    void Uvecaj() {                              // ime metode -> camelCase (uvecaj)
        if (Brojac < maxPokusaja) Brojac++;      // telo if-a bez { }
    }
}
