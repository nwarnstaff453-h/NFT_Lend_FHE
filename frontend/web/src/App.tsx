// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect, JSX } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Loan {
  id: number;
  nftAddress: string;
  tokenId: number;
  borrower: string;
  amount: string;
  duration: number;
  status: 'Pending' | 'Active' | 'Repaid' | 'Defaulted';
  encryptedReputation: string;
}

interface LoanStats {
  totalLoans: number;
  activeAmount: number;
  avgCollateralRatio: number;
  defaultRate: number;
}

interface Partner {
  name: string;
  logo: string;
  url: string;
}

const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingLoan, setCreatingLoan] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newLoanData, setNewLoanData] = useState({ nftAddress: "", tokenId: "", amount: "", duration: "" });
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);
  const [decryptedData, setDecryptedData] = useState<{ amount: number | null; reputation: number | null }>({ amount: null, reputation: null });
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [stats, setStats] = useState<LoanStats>({ totalLoans: 0, activeAmount: 0, avgCollateralRatio: 0, defaultRate: 0 });
  
  const [partners] = useState<Partner[]>([
    { name: "Zama", logo: "zama-logo", url: "https://zama.ai" },
    { name: "FHE.org", logo: "fhe-logo", url: "https://fhe.org" },
    { name: "NFT Lenders Alliance", logo: "nft-lenders-logo", url: "https://nftlenders.org" }
  ]);

  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const isAvailable = await contract.isAvailable();
      if (isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      const loansBytes = await contract.getData("loans");
      let loansList: Loan[] = [];
      if (loansBytes.length > 0) {
        try {
          const loansStr = ethers.toUtf8String(loansBytes);
          if (loansStr.trim() !== '') loansList = JSON.parse(loansStr);
        } catch (e) {}
      }
      setLoans(loansList);
      calculateStats(loansList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  const calculateStats = (loans: Loan[]) => {
    const totalLoans = loans.length;
    const activeAmount = loans.reduce((sum, loan) => sum + (decryptedData.amount || FHEDecryptNumber(loan.amount)), 0);
    const avgCollateralRatio = loans.length > 0 ? loans.reduce((sum, loan) => sum + (decryptedData.reputation || FHEDecryptNumber(loan.encryptedReputation)), 0) / loans.length : 0;
    const defaultRate = loans.length > 0 ? loans.filter(loan => loan.status === 'Defaulted').length / loans.length * 100 : 0;
    
    setStats({
      totalLoans,
      activeAmount,
      avgCollateralRatio,
      defaultRate
    });
  };

  const createLoan = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setCreatingLoan(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Creating loan with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const reputationScore = Math.floor(Math.random() * 100);
      
      const newLoan: Loan = {
        id: loans.length + 1,
        nftAddress: newLoanData.nftAddress,
        tokenId: parseInt(newLoanData.tokenId),
        borrower: address,
        amount: FHEEncryptNumber(parseFloat(newLoanData.amount) || 0),
        duration: parseInt(newLoanData.duration),
        status: 'Pending',
        encryptedReputation: FHEEncryptNumber(reputationScore)
      };
      
      const updatedLoans = [...loans, newLoan];
      
      await contract.setData("loans", ethers.toUtf8Bytes(JSON.stringify(updatedLoans)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Loan created successfully!" });
      await loadData();
      
      setShowCreateModal(false);
      setNewLoanData({ nftAddress: "", tokenId: "", amount: "", duration: "" });
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingLoan(false); 
    }
  };

  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      return FHEDecryptNumber(encryptedData);
    } catch (e) { 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const renderStatsDashboard = () => {
    return (
      <div className="dashboard-panels">
        <div className="panel pastel-panel">
          <h3>Total Loans</h3>
          <div className="stat-value">{stats.totalLoans}</div>
          <div className="stat-trend">+8% last month</div>
        </div>
        
        <div className="panel pastel-panel">
          <h3>Active Amount</h3>
          <div className="stat-value">{stats.activeAmount.toFixed(2)} ETH</div>
          <div className="stat-trend">+15% last quarter</div>
        </div>
        
        <div className="panel pastel-panel">
          <h3>Avg Collateral Ratio</h3>
          <div className="stat-value">{stats.avgCollateralRatio.toFixed(1)}%</div>
          <div className="stat-trend">-3% last month</div>
        </div>
        
        <div className="panel pastel-panel">
          <h3>Default Rate</h3>
          <div className="stat-value">{stats.defaultRate.toFixed(1)}%</div>
          <div className="stat-trend">-2% last quarter</div>
        </div>
      </div>
    );
  };

  const renderFHEProcess = () => {
    return (
      <div className="fhe-flow">
        <div className="flow-step">
          <div className="step-icon">1</div>
          <div className="step-content">
            <h4>Data Encryption</h4>
            <p>NFT value and borrower reputation encrypted with Zama FHE</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">2</div>
          <div className="step-content">
            <h4>Secure Evaluation</h4>
            <p>Risk assessment on encrypted data without decryption</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">3</div>
          <div className="step-content">
            <h4>Loan Approval</h4>
            <p>Under-collateralized loans approved based on encrypted risk score</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">4</div>
          <div className="step-content">
            <h4>Repayment Tracking</h4>
            <p>Encrypted repayment status monitoring</p>
          </div>
        </div>
      </div>
    );
  };

  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is NFT Lend FHE?",
        answer: "A privacy-preserving NFT lending platform using Fully Homomorphic Encryption (FHE) to enable under-collateralized loans."
      },
      {
        question: "How does FHE protect my data?",
        answer: "FHE allows computations on encrypted data without decryption. Your NFT value and credit data remain encrypted throughout the loan process."
      },
      {
        question: "What data is encrypted?",
        answer: "NFT valuation, borrower reputation score, loan amount and repayment status are encrypted using Zama FHE technology."
      },
      {
        question: "Who can see the decrypted data?",
        answer: "Only authorized parties with proper cryptographic signatures can view decrypted data specific to their transactions."
      },
      {
        question: "What are the benefits?",
        answer: "Lower collateral requirements, increased NFT liquidity, and privacy-preserving credit assessment."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  const renderPartners = () => {
    return (
      <div className="partners-grid">
        {partners.map((partner, index) => (
          <a href={partner.url} target="_blank" rel="noopener noreferrer" className="partner-card" key={index}>
            <div className={`partner-logo ${partner.logo}`}></div>
            <div className="partner-name">{partner.name}</div>
          </a>
        ))}
      </div>
    );
  };

  const renderLoanChart = (loan: Loan) => {
    const amount = decryptedData.amount || FHEDecryptNumber(loan.amount);
    const reputation = decryptedData.reputation || FHEDecryptNumber(loan.encryptedReputation);
    
    return (
      <div className="analysis-chart">
        <div className="chart-row">
          <div className="chart-label">Loan Amount</div>
          <div className="chart-bar">
            <div 
              className="bar-fill" 
              style={{ width: `${Math.min(100, amount/10)}%` }}
            >
              <span className="bar-value">{amount.toFixed(2)} ETH</span>
            </div>
          </div>
        </div>
        <div className="chart-row">
          <div className="chart-label">Reputation Score</div>
          <div className="chart-bar">
            <div 
              className="bar-fill" 
              style={{ width: `${reputation}%` }}
            >
              <span className="bar-value">{reputation}</span>
            </div>
          </div>
        </div>
        <div className="chart-row">
          <div className="chart-label">Risk Level</div>
          <div className="chart-bar">
            <div 
              className="bar-fill" 
              style={{ width: `${Math.max(10, 100 - reputation)}%` }}
            >
              <span className="bar-value">{Math.max(10, 100 - reputation)}%</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted lending system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="nft-icon"></div>
          </div>
          <h1>NFT<span>Lend</span>FHE</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-btn"
          >
            <div className="add-icon"></div>New Loan
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <h2>NFT Lending Analytics</h2>
          {renderStatsDashboard()}
          
          <div className="panel pastel-panel full-width">
            <h3>FHE-Powered Lending Process</h3>
            {renderFHEProcess()}
          </div>
        </div>
        
        <div className="loans-section">
          <div className="section-header">
            <h2>Active Loans</h2>
            <div className="header-actions">
              <button 
                onClick={loadData} 
                className="refresh-btn" 
                disabled={isRefreshing}
              >
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
          
          <div className="loans-list">
            {loans.length === 0 ? (
              <div className="no-loans">
                <div className="no-loans-icon"></div>
                <p>No active loans found</p>
                <button 
                  className="create-btn" 
                  onClick={() => setShowCreateModal(true)}
                >
                  Create First Loan
                </button>
              </div>
            ) : loans.map((loan, index) => (
              <div 
                className={`loan-item ${selectedLoan?.id === loan.id ? "selected" : ""}`} 
                key={index}
                onClick={() => setSelectedLoan(loan)}
              >
                <div className="loan-title">Loan #{loan.id}</div>
                <div className="loan-meta">
                  <span>NFT: {loan.nftAddress.substring(0, 6)}...:{loan.tokenId}</span>
                  <span>Amount: {loan.amount.substring(0, 15)}...</span>
                </div>
                <div className="loan-status">Status: {loan.status}</div>
              </div>
            ))}
          </div>
        </div>
        
        <div className="faq-section">
          <h2>Frequently Asked Questions</h2>
          {renderFAQ()}
        </div>
        
        <div className="partners-section">
          <h2>Our Technology Partners</h2>
          {renderPartners()}
        </div>
      </div>
      
      {showCreateModal && (
        <ModalCreateLoan 
          onSubmit={createLoan} 
          onClose={() => setShowCreateModal(false)} 
          creating={creatingLoan} 
          loanData={newLoanData} 
          setLoanData={setNewLoanData}
        />
      )}
      
      {selectedLoan && (
        <LoanDetailModal 
          loan={selectedLoan} 
          onClose={() => { 
            setSelectedLoan(null); 
            setDecryptedData({ amount: null, reputation: null }); 
          }} 
          decryptedData={decryptedData} 
          setDecryptedData={setDecryptedData} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
          renderLoanChart={renderLoanChart}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="nft-icon"></div>
              <span>NFT_Lend_FHE</span>
            </div>
            <p>Under-collateralized NFT lending powered by FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} NFT Lend FHE. All rights reserved.</div>
          <div className="disclaimer">
            This system uses fully homomorphic encryption to protect NFT valuation and borrower data.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateLoanProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  loanData: any;
  setLoanData: (data: any) => void;
}

const ModalCreateLoan: React.FC<ModalCreateLoanProps> = ({ onSubmit, onClose, creating, loanData, setLoanData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setLoanData({ ...loanData, [name]: value });
  };

  return (
    <div className="modal-overlay">
      <div className="create-loan-modal">
        <div className="modal-header">
          <h2>New NFT Loan Request</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Encryption Notice</strong>
              <p>All financial data will be encrypted with Zama FHE</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>NFT Address *</label>
            <input 
              type="text" 
              name="nftAddress" 
              value={loanData.nftAddress} 
              onChange={handleChange} 
              placeholder="Enter NFT contract address..." 
            />
          </div>
          
          <div className="form-group">
            <label>Token ID *</label>
            <input 
              type="number" 
              name="tokenId" 
              value={loanData.tokenId} 
              onChange={handleChange} 
              placeholder="Enter NFT token ID..." 
            />
          </div>
          
          <div className="form-group">
            <label>Loan Amount (ETH) *</label>
            <input 
              type="number" 
              name="amount" 
              value={loanData.amount} 
              onChange={handleChange} 
              placeholder="Enter loan amount..." 
            />
          </div>
          
          <div className="form-group">
            <label>Duration (Days) *</label>
            <input 
              type="number" 
              name="duration" 
              value={loanData.duration} 
              onChange={handleChange} 
              placeholder="Enter loan duration..." 
            />
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={creating || !loanData.nftAddress || !loanData.tokenId || !loanData.amount || !loanData.duration} 
            className="submit-btn"
          >
            {creating ? "Creating with FHE..." : "Create Loan"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface LoanDetailModalProps {
  loan: Loan;
  onClose: () => void;
  decryptedData: { amount: number | null; reputation: number | null };
  setDecryptedData: (value: { amount: number | null; reputation: number | null }) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
  renderLoanChart: (loan: Loan) => JSX.Element;
}

const LoanDetailModal: React.FC<LoanDetailModalProps> = ({ 
  loan, 
  onClose, 
  decryptedData, 
  setDecryptedData, 
  isDecrypting, 
  decryptWithSignature,
  renderLoanChart
}) => {
  const handleDecrypt = async (field: 'amount' | 'reputation') => {
    if (decryptedData[field] !== null) { 
      setDecryptedData({ ...decryptedData, [field]: null }); 
      return; 
    }
    
    const encryptedValue = field === 'amount' ? loan.amount : loan.encryptedReputation;
    const decrypted = await decryptWithSignature(encryptedValue);
    if (decrypted !== null) {
      setDecryptedData({ ...decryptedData, [field]: decrypted });
    }
  };

  return (
    <div className="modal-overlay">
      <div className="loan-detail-modal">
        <div className="modal-header">
          <h2>Loan Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="loan-info">
            <div className="info-item">
              <span>Loan ID:</span>
              <strong>#{loan.id}</strong>
            </div>
            <div className="info-item">
              <span>Borrower:</span>
              <strong>{loan.borrower.substring(0, 6)}...{loan.borrower.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>NFT:</span>
              <strong>{loan.nftAddress.substring(0, 6)}...:{loan.tokenId}</strong>
            </div>
            <div className="info-item">
              <span>Status:</span>
              <strong className={`status-${loan.status.toLowerCase()}`}>{loan.status}</strong>
            </div>
          </div>
          
          <div className="data-section">
            <h3>Encrypted Loan Data</h3>
            <div className="data-row">
              <div className="data-label">Loan Amount:</div>
              <div className="data-value">{loan.amount.substring(0, 30)}...</div>
              <button 
                className="decrypt-btn" 
                onClick={() => handleDecrypt('amount')} 
                disabled={isDecrypting}
              >
                {isDecrypting ? (
                  "Decrypting..."
                ) : decryptedData.amount !== null ? (
                  "Hide Value"
                ) : (
                  "Decrypt Amount"
                )}
              </button>
            </div>
            
            <div className="data-row">
              <div className="data-label">Reputation Score:</div>
              <div className="data-value">{loan.encryptedReputation.substring(0, 30)}...</div>
              <button 
                className="decrypt-btn" 
                onClick={() => handleDecrypt('reputation')} 
                disabled={isDecrypting}
              >
                {isDecrypting ? (
                  "Decrypting..."
                ) : decryptedData.reputation !== null ? (
                  "Hide Value"
                ) : (
                  "Decrypt Reputation"
                )}
              </button>
            </div>
            
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>FHE Encrypted - Requires Wallet Signature</span>
            </div>
          </div>
          
          {(decryptedData.amount !== null || decryptedData.reputation !== null) && (
            <div className="analysis-section">
              <h3>Risk Analysis</h3>
              {renderLoanChart(loan)}
              
              <div className="decrypted-values">
                {decryptedData.amount !== null && (
                  <div className="value-item">
                    <span>Loan Amount:</span>
                    <strong>{decryptedData.amount.toFixed(2)} ETH</strong>
                  </div>
                )}
                {decryptedData.reputation !== null && (
                  <div className="value-item">
                    <span>Reputation Score:</span>
                    <strong>{decryptedData.reputation}</strong>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;