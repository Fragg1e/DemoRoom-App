import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

interface LegalConfig {
  privacy: {
    operator: string;
    contact: string;
    effectiveDate: string;
    providersAndLocations: string;
    retention: string;
    applicableRights: string;
  } | null;
  copyright: {
    email: string;
    designatedAgent?: { name: string; address: string; phone: string };
  } | null;
}

@Component({
  imports: [RouterLink],
  template: `
    <main>
      @if (copyrightPage) {
        <h1>Copyright reports</h1>
      } @else {
        <h1>Privacy notice</h1>
      }

      @if (config(); as legal) {
        @if (copyrightPage) {
          @if (legal.copyright; as contact) {
            <section>
              <h2>{{ contact.designatedAgent ? 'Designated copyright agent' : 'Copyright reporting contact' }}</h2>
              @if (contact.designatedAgent; as agent) {
                <p>{{ agent.name }}</p>
                <p class="preserve-lines">{{ agent.address }}</p>
                <p>{{ agent.phone }}</p>
              }
              <p>Email <a [href]="'mailto:' + contact.email">{{ contact.email }}</a> to submit a notice or counter-notice.</p>
            </section>
          } @else {
            <p>This server has no published copyright email. See <a routerLink="/support">Help and reporting</a> for help contacting the operator.</p>
          }
          <section>
            <h2>Submit a copyright notice</h2>
            <p>For a report under another country’s rules, tell the operator which work and material are involved, where to find the material, why you believe the use is unlawful, and how to reach you.</p>
            <p>For a U.S. DMCA notice, include all of the following.</p>
            <ul>
              <li>Your physical or electronic signature as the rights holder or authorized representative.</li>
              <li>The copyrighted work or a representative list of the works involved.</li>
              <li>The material you want disabled and enough detail to locate it, such as a DemoRoom URL, title and version. Send private links only to the reporting contact.</li>
              <li>Your address, telephone number and email address, if available.</li>
              <li>A statement that you believe in good faith that the use is unauthorized by the copyright owner, its agent, or the law.</li>
              <li>A statement that the notice is accurate and, under penalty of perjury, that you are authorized to act for the owner of the exclusive right involved.</li>
            </ul>
          </section>
          <section>
            <h2>Submit a counter-notice</h2>
            <p>If your material was disabled and you believe this resulted from mistake or misidentification, a U.S. DMCA counter-notice includes the following.</p>
            <ul>
              <li>Your physical or electronic signature.</li>
              <li>The removed material and its location before access was disabled.</li>
              <li>A statement under penalty of perjury that you believe in good faith that the removal resulted from mistake or misidentification.</li>
              <li>Your name, address and telephone number.</li>
              <li>Your consent to jurisdiction of the federal district court for your address, or if outside the United States, a federal district where the service provider may be found, and your acceptance of service from the person who submitted the notice or their agent.</li>
            </ul>
            <p>The operator may forward a qualifying counter-notice, including your contact details, to the person who sent the original notice.</p>
          </section>
        } @else {
          @if (legal.privacy; as notice) {
            <p>Effective {{ notice.effectiveDate }}</p>
            <p>This server is operated by {{ notice.operator }}. For privacy questions or requests, email <a [href]="'mailto:' + notice.contact">{{ notice.contact }}</a>.</p>
          } @else {
            <p>This page describes how the app handles information. The server operator has yet to publish its contact, retention and hosting details. See <a routerLink="/support">Help and reporting</a> for available contact information.</p>
          }
          <section>
            <h2>Information DemoRoom uses</h2>
            <p>DemoRoom uses your username, email and account credentials to create and protect your account. The server stores hashes for passwords, verification codes and recovery codes. It uses your email for verification and account security messages when email is configured.</p>
            <p>The app stores profile information you add, band membership and invitations, and content you upload or create, including recordings, artwork, comments, reactions and sharing settings. It uses this information to provide the workspace and enforce permissions. Hosting and security systems may process IP addresses and request information to deliver the service and handle abuse.</p>
          </section>
          <section>
            <h2>Who can see your information</h2>
            <p>Access depends on workspace membership and your sharing settings. Band members can download originals. Approved listeners can play shared versions and use their feedback thread. Anyone with an enabled listen-only link for a personal demo can play the current recording. Recipients can keep copies they already received.</p>
            <p>People who can read your comments can see your username and profile picture. Your band profile settings control other profile sharing. Hosting and mail providers process the information needed to run their services. Information in copyright complaints or counter-notices may be disclosed as needed to handle the claim or meet legal obligations.</p>
          </section>
          <section>
            <h2>Device storage</h2>
            <p>Web sign-in credentials are held in memory. Android uses temporary files to play recordings. Windows protects saved sync credentials with Windows data protection and stores synced recordings in your local music folder. Exports, synced copies and external music libraries can keep recordings independently of your DemoRoom account.</p>
          </section>
          @if (legal.privacy; as notice) {
            <section>
              <h2>Providers and processing locations</h2>
              <p class="preserve-lines">{{ notice.providersAndLocations }}</p>
            </section>
            <section>
              <h2>Retention and backups</h2>
              <p class="preserve-lines">{{ notice.retention }}</p>
            </section>
          }
          <section>
            <h2>Access and deletion requests</h2>
            <p>In <a routerLink="/account">Account settings</a> you can download selected records and submit or cancel an account deletion request. The operator reviews requests involving shared workspaces, backups or legal obligations. Use the privacy contact for broader requests and questions.</p>
            @if (legal.privacy; as notice) {
              <p class="preserve-lines">{{ notice.applicableRights }}</p>
            }
          </section>
        }
      } @else if (failed()) {
        <p role="alert">Could not load this page. Try again or visit <a routerLink="/support">Help and reporting</a>.</p>
        <button type="button" class="secondary" (click)="load()">Try again</button>
      } @else {
        <p role="status">Loading…</p>
      }
    </main>
  `,
  styles: `
    main { max-width: 46rem; margin-inline: auto }
    section { margin-block: 1.75rem }
    .preserve-lines { white-space: pre-wrap }
    li { margin-block: .4rem }
  `,
})
export class LegalPage {
  private readonly http = inject(HttpClient);
  protected readonly copyrightPage = inject(ActivatedRoute).snapshot.data['copyright'] === true;
  protected readonly config = signal<LegalConfig | null>(null);
  protected readonly failed = signal(false);

  constructor() {
    this.load();
  }

  protected load() {
    this.failed.set(false);
    this.http.get<LegalConfig>('/api/legal').subscribe({
      next: value => this.config.set(value),
      error: () => this.failed.set(true),
    });
  }
}
